// Runs a private Ollama server that lives exactly as long as the app.
// Start: spawn `ollama serve` on a private port. Stop: kill the whole process tree,
// because the model itself runs in child "runner" processes that hold the VRAM.
const { spawn, execFile, execFileSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')

const HOST = '127.0.0.1'
const PORT = 11435 // not 11434, so a separately installed Ollama (e.g. for Cline) keeps working
const URL = `http://${HOST}:${PORT}`
const READY_TIMEOUT_MS = 30000
const MAX_LOG_BYTES = 5 * 1024 * 1024

const run = (file, args) =>
  new Promise((resolve) => {
    execFile(file, args, { windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout)))
  })

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

// The app ships for Windows. On a Mac (only used for `npm run app:dev` while working on the interface)
// the same engine runs with the Mac's own Ollama and Mac process tools.
const IS_WIN = process.platform === 'win32'

async function isOllamaPid(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (!IS_WIN) return /ollama/i.test(await run('ps', ['-p', String(pid), '-o', 'comm=']))
  const out = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
  return /"ollama\.exe"/i.test(out)
}

// Kill the process and its children (the runners holding the model).
async function killTree(pid) {
  if (IS_WIN) return run('taskkill', ['/PID', String(pid), '/T', '/F'])
  await run('pkill', ['-KILL', '-P', String(pid)])
  try {
    process.kill(pid, 'SIGKILL')
  } catch {}
}

// PID of whatever is listening on our port, from `netstat -ano` (Windows) or `lsof` (Mac).
async function pidOnPort() {
  if (!IS_WIN) return Number((await run('lsof', ['-nP', `-iTCP:${PORT}`, '-sTCP:LISTEN', '-t'])).trim().split('\n')[0]) || null
  const out = await run('netstat', ['-ano', '-p', 'tcp'])
  for (const line of out.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    if (cols[1] === `${HOST}:${PORT}` && cols[3] === 'LISTENING') return Number(cols[4])
  }
  return null
}

async function ping() {
  try {
    const r = await fetch(`${URL}/api/version`, { signal: AbortSignal.timeout(1000) })
    return r.ok ? (await r.json()).version : null
  } catch {
    return null
  }
}

// Our own downloaded copy first (added in a later phase), then a normal Ollama install.
function findOllamaExe(userData) {
  if (!IS_WIN) {
    const mac = ['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama']
    return mac.find((p) => fs.existsSync(p)) || null
  }
  const candidates = [
    path.join(userData, 'runtime', 'ollama', 'ollama.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Ollama', 'ollama.exe'),
  ].filter(Boolean)
  return candidates.find((p) => fs.existsSync(p)) || null
}

function tail(file, lines = 15) {
  try {
    return fs.readFileSync(file, 'utf8').trimEnd().split(/\r?\n/).slice(-lines).join('\n')
  } catch {
    return ''
  }
}

function createEngine({ userData, getModelsDir, onStatus }) {
  const pidFile = path.join(userData, 'ollama.pid')
  const logFile = path.join(userData, 'logs', 'ollama.log')
  let child = null
  let status = { state: 'stopped', url: URL }
  let starting = null

  const set = (patch) => {
    status = { ...status, ...patch }
    onStatus(status)
  }

  // Leftovers from a crash or a Task Manager kill: the PID we wrote last time,
  // or any ollama.exe still holding our port.
  async function cleanupStale() {
    let pid = null
    try {
      pid = Number(fs.readFileSync(pidFile, 'utf8').trim())
    } catch {}
    if (pid && (await isOllamaPid(pid))) await killTree(pid)
    fs.rmSync(pidFile, { force: true })

    const holder = await pidOnPort()
    if (holder && (await isOllamaPid(holder))) {
      await killTree(holder)
      await delay(500)
    }
  }

  async function doStart() {
    set({ state: 'starting', error: null, log: null, version: null })
    const exe = findOllamaExe(userData)
    if (!exe) {
      set({
        state: 'error',
        error: IS_WIN
          ? 'Ollama was not found on this PC. Install it from ollama.com for now; a later version of Unix downloads its own copy.'
          : 'Ollama was not found on this Mac. Install it with `brew install ollama` or from ollama.com.',
      })
      return
    }

    await cleanupStale()
    if (await pidOnPort()) {
      set({ state: 'error', error: `Port ${PORT} is already in use by another program.` })
      return
    }

    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    try {
      if (fs.statSync(logFile).size > MAX_LOG_BYTES) fs.rmSync(logFile)
    } catch {}
    const logFd = fs.openSync(logFile, 'a')
    fs.writeSync(logFd, `\n--- ${new Date().toISOString()} starting ${exe} on ${URL} ---\n`)

    const env = { ...process.env, OLLAMA_HOST: `${HOST}:${PORT}` }
    const modelsDir = getModelsDir()
    if (modelsDir) env.OLLAMA_MODELS = modelsDir

    const proc = spawn(exe, ['serve'], { env, windowsHide: true, stdio: ['ignore', logFd, logFd] })
    fs.closeSync(logFd)
    child = proc
    let exited = false
    proc.on('error', () => {
      exited = true
    })
    proc.on('exit', (code) => {
      exited = true
      fs.rmSync(pidFile, { force: true })
      if (child === proc) {
        child = null
        if (status.state !== 'stopping' && status.state !== 'stopped') {
          set({ state: 'error', error: `Ollama stopped unexpectedly (exit code ${code}).`, log: tail(logFile) })
        }
      }
    })
    if (proc.pid) fs.writeFileSync(pidFile, String(proc.pid))

    const deadline = Date.now() + READY_TIMEOUT_MS
    while (Date.now() < deadline && !exited) {
      const version = await ping()
      if (version) {
        set({ state: 'ready', version, exe })
        return
      }
      await delay(250)
    }
    if (!exited) {
      await stop()
      set({ state: 'error', error: 'Ollama did not start within 30 seconds.', log: tail(logFile) })
    } else if (status.state === 'starting') {
      set({ state: 'error', error: 'Ollama could not start.', log: tail(logFile) })
    }
  }

  function start() {
    if (!starting) starting = doStart().finally(() => (starting = null))
    return starting
  }

  async function stop() {
    const proc = child
    if (!proc) return
    set({ state: 'stopping' })
    const gone = new Promise((r) => proc.once('exit', r))
    await killTree(proc.pid)
    await Promise.race([gone, delay(5000)])
    child = null
    fs.rmSync(pidFile, { force: true })
    set({ state: 'stopped' })
  }

  async function restart() {
    await stop()
    return start()
  }

  // Last-resort, synchronous: used from process 'exit' when the async path didn't run.
  function killSync() {
    if (!child?.pid) return
    try {
      if (IS_WIN) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      else {
        execFileSync('pkill', ['-KILL', '-P', String(child.pid)], { stdio: 'ignore' })
        process.kill(child.pid, 'SIGKILL')
      }
    } catch {}
    fs.rmSync(pidFile, { force: true })
  }

  return { start, stop, restart, killSync, getStatus: () => status, url: URL, logFile }
}

module.exports = { createEngine, OLLAMA_URL: URL }
