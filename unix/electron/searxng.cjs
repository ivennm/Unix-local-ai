// Web search engine: a private SearXNG that only this PC can reach (127.0.0.1).
// - Runtime: python.org's embeddable Python + a pinned SearXNG commit + its packages (search-runtime.json,
//   searxng-requirements.txt), downloaded into <userData>\runtime\searxng the first time search is turned on.
// - Settings: <userData>\search\settings.yml, written by Unix on every start (the user never edits it).
// - Process: started when search is on, stopped with the app (like Ollama and ComfyUI).
// SearXNG keeps no index of its own: it sends each search to several public engines and merges the results.
const { spawn, execFile, execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const net = require('node:net')
const path = require('node:path')
const { download } = require('./runtime.cjs')
const PINNED = require('./search-runtime.json')

const HOST = '127.0.0.1'
const DEFAULT_PORT = 11490
const READY_TIMEOUT_MS = 60000
const MAX_LOG_BYTES = 5 * 1024 * 1024

// Engines Unix asks, chosen by testing from a home connection on Windows (December 2026):
//   bing, yahoo: answered every search. brave: good, but rate-limits fast bursts. duckduckgo: often asks for a
//   CAPTCHA; SearXNG then rests it and uses the others. News: bing news, brave news, duckduckgo news.
// Left out: google and qwant (refused every search), mojeek and startpage (proof-of-work CAPTCHAs),
// wikipedia (requires a contact address sent with every search; Wikipedia pages still come through the others).
const ENGINES = [
  { name: 'bing', label: 'Bing', kind: 'web' },
  { name: 'yahoo', label: 'Yahoo', kind: 'web' },
  { name: 'brave', label: 'Brave', kind: 'web' },
  { name: 'duckduckgo', label: 'DuckDuckGo', kind: 'web' },
  { name: 'bing news', label: 'Bing News', kind: 'news' },
  { name: 'brave.news', label: 'Brave News', kind: 'news' },
  { name: 'duckduckgo news', label: 'DuckDuckGo News', kind: 'news' },
]
// Engines SearXNG ships switched off; Unix turns them on.
const SWITCH_ON = ['bing', 'yahoo', 'brave']

const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (file, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 1 << 24, ...opts }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || err?.message || '') })
    )
  })

// ---------- Runtime (download + install) ----------

const searchDir = (userData) => path.join(userData, 'runtime', 'searxng')
const versionFile = (userData) => path.join(searchDir(userData), 'unix-runtime-version.txt')
const pythonExe = (userData) => path.join(searchDir(userData), 'python', 'python.exe')

function searchRuntimeStatus(userData) {
  let version = null
  try {
    version = fs.readFileSync(versionFile(userData), 'utf8').trim()
  } catch {}
  return {
    installed:
      version === PINNED.version &&
      fs.existsSync(pythonExe(userData)) &&
      fs.existsSync(path.join(searchDir(userData), 'searx', 'webapp.py')),
    version,
    wanted: PINNED.version,
    sizeBytes: PINNED.sizeBytes,
  }
}

const tarExe = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
// Unpack an archive, optionally only the paths matching `only` (tar patterns).
async function unpack(archive, dir, only = []) {
  const r = await run(tarExe(), ['-xf', archive, '-C', dir, ...only])
  if (!r.ok) throw new Error(`Could not unpack ${path.basename(archive)}: ${r.stderr.trim().split('\n').pop()}`)
}

let runtimeJob = null
/**
 * Make sure the pinned search engine is installed. Skips work if it already is.
 * onProgress({ stage: 'downloading' | 'installing' | 'done', completed, total })
 */
function ensureSearchRuntime(userData, { onProgress = () => {}, signal } = {}) {
  if (searchRuntimeStatus(userData).installed) return Promise.resolve()
  if (runtimeJob) return runtimeJob
  runtimeJob = (async () => {
    const base = path.join(userData, 'runtime')
    await fsp.mkdir(base, { recursive: true })
    const parts = [
      { key: 'python', file: path.join(base, `searxng-python-${PINNED.python.version}.zip`) },
      { key: 'pip', file: path.join(base, `pip-${PINNED.pip.version}-py3-none-any.whl`) },
      { key: 'searxng', file: path.join(base, `searxng-${PINNED.searxng.commit.slice(0, 8)}.zip`) },
    ]
    // One progress bar over the three downloads, then the packages pip fetches.
    const total = parts.reduce((n, p) => n + PINNED[p.key].sizeBytes, 0) + PINNED.packagesBytes
    let done = 0
    for (const p of parts) {
      const pin = PINNED[p.key]
      if (!fs.existsSync(p.file)) {
        await download(pin.url, p.file, {
          sha256: pin.sha256,
          signal,
          onProgress: ({ completed }) => onProgress({ stage: 'downloading', completed: done + completed, total }),
        })
      }
      done += pin.sizeBytes
    }

    onProgress({ stage: 'installing', completed: done, total })
    const tmp = path.join(base, 'searxng.tmp')
    await fsp.rm(tmp, { recursive: true, force: true })
    const py = path.join(tmp, 'python')
    await fsp.mkdir(py, { recursive: true })
    await unpack(parts[0].file, py)
    const pth = (await fsp.readdir(py)).find((f) => /^python\d+\._pth$/.test(f))
    const zip = (await fsp.readdir(py)).find((f) => /^python\d+\.zip$/.test(f))
    if (!pth || !zip || !fs.existsSync(path.join(py, 'python.exe'))) throw new Error('The Python download is not the expected build.')
    // Embeddable Python ignores PYTHONPATH and site-packages unless its ._pth file lists them.
    // '..' is the search folder itself, so `import searx` finds the SearXNG source next to python\.
    await fsp.writeFile(path.join(py, pth), [zip, '.', 'Lib\\site-packages', '..', 'import site', ''].join('\r\n'))

    // Only the searx\ package is needed (the archive's server templates have names Windows can't store).
    const top = `searxng-${PINNED.searxng.commit}`
    const src = path.join(tmp, 'src')
    await fsp.mkdir(src, { recursive: true })
    await unpack(parts[2].file, src, [`${top}/searx`])
    if (!fs.existsSync(path.join(src, top, 'searx', 'webapp.py'))) throw new Error('The SearXNG download did not contain searx\\webapp.py.')
    await fsp.rename(path.join(src, top, 'searx'), path.join(tmp, 'searx'))
    await fsp.rm(src, { recursive: true, force: true })

    // Packages: exact versions, prebuilt Windows files only, each checked against its hash.
    const r = await pipInstall(py, parts[1].file, path.join(__dirname, 'searxng-requirements.txt'), signal, (n) =>
      onProgress({ stage: 'installing', completed: done + Math.min(n, PINNED.packagesBytes), total })
    )
    if (!r.ok) throw new Error(`Installing the search engine's packages failed: ${r.error}`)
    // SearXNG imports `pwd` (Linux only) for one error message about valkey, which Unix doesn't use.
    await fsp.writeFile(
      path.join(py, 'Lib', 'site-packages', 'pwd.py'),
      '# Stand-in for the Linux-only pwd module (SearXNG only uses it in a valkey error message).\ndef getpwuid(uid):\n    raise KeyError(uid)\n'
    )

    const final = searchDir(userData)
    await fsp.rm(final, { recursive: true, force: true })
    await fsp.rename(tmp, final)
    await fsp.writeFile(versionFile(userData), PINNED.version)
    for (const p of parts) await fsp.rm(p.file, { force: true })
    onProgress({ stage: 'done' })
  })().finally(() => {
    runtimeJob = null
  })
  return runtimeJob
}

// Runs pip straight from its wheel (embeddable Python has no pip). onBytes(n) gets the bytes downloaded so far.
function pipInstall(py, pipWheel, requirements, signal, onBytes) {
  return new Promise((resolve) => {
    const args = [
      path.join(pipWheel, 'pip'),
      'install',
      '--no-cache-dir',
      '--disable-pip-version-check',
      '--no-warn-script-location',
      '--only-binary=:all:',
      '--require-hashes',
      '--no-deps',
      '--progress-bar', 'raw',
      '-r', requirements,
    ]
    const proc = spawn(path.join(py, 'python.exe'), args, {
      cwd: py,
      env: { ...process.env, PYTHONNOUSERSITE: '1', PYTHONIOENCODING: 'utf-8', PIP_REQUIRE_VIRTUALENV: '0' },
      windowsHide: true,
    })
    let out = ''
    let bytes = 0
    let current = 0
    const onData = (d) => {
      const s = String(d)
      out = (out + s).slice(-8000)
      // --progress-bar raw prints "Progress <done> of <total>" per file.
      for (const m of s.matchAll(/Progress (\d+) of (\d+)/g)) {
        const now = Number(m[1])
        if (now < current) bytes += current // next file
        current = now
        onBytes(bytes + current)
      }
    }
    proc.stdout.on('data', onData)
    proc.stderr.on('data', onData)
    const abort = () => proc.kill()
    signal?.addEventListener('abort', abort, { once: true })
    proc.on('error', (e) => resolve({ ok: false, error: String(e.message || e) }))
    proc.on('exit', (code) => {
      signal?.removeEventListener('abort', abort)
      const last = out.trim().split(/\r?\n/).filter((l) => /error/i.test(l)).pop() || out.trim().split(/\r?\n/).pop()
      resolve(code === 0 ? { ok: true } : { ok: false, error: last || `pip exited with code ${code}` })
    })
  })
}

async function removeSearchRuntime(userData) {
  await fsp.rm(searchDir(userData), { recursive: true, force: true })
}

// ---------- Settings ----------

// SearXNG's settings.yml. use_default_settings keeps SearXNG's own defaults for everything not listed here.
function settingsYaml({ port, secret, engines }) {
  const q = (s) => JSON.stringify(s) // YAML accepts JSON strings
  const lines = [
    'use_default_settings:',
    '  engines:',
    '    keep_only:',
    ...engines.map((e) => `      - ${q(e)}`),
    'general:',
    '  instance_name: "Unix search"',
    '  enable_metrics: false',
    'search:',
    '  safe_search: 1',
    '  autocomplete: ""',
    '  formats: [json]',
    'server:',
    `  bind_address: "${HOST}"`,
    `  port: ${port}`,
    `  secret_key: ${q(secret)}`,
    '  limiter: false',
    '  public_instance: false',
    '  image_proxy: false',
    'valkey:',
    '  url: false',
    'outgoing:',
    '  request_timeout: 3.0',
    '  max_request_timeout: 6.0',
    'engines:',
    ...SWITCH_ON.filter((e) => engines.includes(e)).flatMap((e) => [`  - name: ${q(e)}`, '    disabled: false']),
    '',
  ]
  return lines.join('\n')
}

// A random key made once per PC (SearXNG signs its cookies with it; nothing else reads it).
function secretKey(dir) {
  const file = path.join(dir, 'secret.txt')
  try {
    const s = fs.readFileSync(file, 'utf8').trim()
    if (s.length >= 32) return s
  } catch {}
  const s = crypto.randomBytes(32).toString('hex')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, s)
  return s
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.listen(port, HOST, () => srv.close(() => resolve(true)))
  })
}
function anyFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, HOST, () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

// ---------- Process ----------

/**
 * getDisabled(): engine names the user switched off in Settings → Internet.
 * onStatus({ state: stopped|starting|ready|stopping|error, url, error, log }).
 */
function createSearchEngine({ userData, getDisabled = () => [], onStatus = () => {} }) {
  const confDir = path.join(userData, 'search')
  const pidFile = path.join(userData, 'searxng.pid')
  const logFile = path.join(userData, 'logs', 'searxng.log')
  let child = null
  let status = { state: 'stopped', url: null, version: PINNED.version }
  let starting = null
  let restarts = 0

  const set = (patch) => {
    status = { ...status, ...patch }
    onStatus(status)
  }
  const tail = (n = 20) => {
    try {
      return fs.readFileSync(logFile, 'utf8').trimEnd().split(/\r?\n/).slice(-n).join('\n')
    } catch {
      return ''
    }
  }
  const killTree = (pid) => run('taskkill', ['/PID', String(pid), '/T', '/F'])

  async function ping(url) {
    try {
      const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(1500) })
      return r.ok
    } catch {
      return false
    }
  }

  async function doStart() {
    if (!searchRuntimeStatus(userData).installed) {
      set({ state: 'error', error: 'The search engine is not installed.' })
      return
    }
    set({ state: 'starting', error: null, log: null })
    try {
      const old = Number(fs.readFileSync(pidFile, 'utf8').trim())
      if (old) await killTree(old)
    } catch {}
    fs.rmSync(pidFile, { force: true })

    const port = (await portFree(DEFAULT_PORT)) ? DEFAULT_PORT : await anyFreePort()
    const url = `http://${HOST}:${port}`
    const off = new Set(getDisabled())
    const engines = ENGINES.map((e) => e.name).filter((e) => !off.has(e))
    await fsp.mkdir(confDir, { recursive: true })
    const settingsFile = path.join(confDir, 'settings.yml')
    await fsp.writeFile(settingsFile, settingsYaml({ port, secret: secretKey(confDir), engines }))

    await fsp.mkdir(path.dirname(logFile), { recursive: true })
    try {
      if (fs.statSync(logFile).size > MAX_LOG_BYTES) fs.rmSync(logFile)
    } catch {}
    const logFd = fs.openSync(logFile, 'a')
    fs.writeSync(logFd, `\n--- ${new Date().toISOString()} starting SearXNG ${PINNED.version} on ${url} ---\n`)
    const proc = spawn(pythonExe(userData), ['-m', 'searx.webapp'], {
      cwd: searchDir(userData),
      env: {
        ...process.env,
        SEARXNG_SETTINGS_PATH: settingsFile,
        PYTHONNOUSERSITE: '1',
        PYTHONIOENCODING: 'utf-8',
      },
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
    })
    fs.closeSync(logFd)
    child = proc
    let exited = false
    proc.on('error', () => (exited = true))
    proc.on('exit', (code) => {
      exited = true
      fs.rmSync(pidFile, { force: true })
      if (child !== proc) return
      child = null
      if (['stopping', 'stopped'].includes(status.state)) return
      // Crashed after it was running: restart once, then report.
      if (status.state === 'ready' && restarts < 1) {
        restarts++
        set({ state: 'stopped' })
        start()
        return
      }
      set({ state: 'error', error: `The search engine stopped unexpectedly (exit code ${code}).`, log: tail() })
    })
    if (proc.pid) fs.writeFileSync(pidFile, String(proc.pid))

    const deadline = Date.now() + READY_TIMEOUT_MS
    while (Date.now() < deadline && !exited) {
      if (await ping(url)) {
        set({ state: 'ready', url })
        return
      }
      await delay(300)
    }
    if (!exited) {
      await stop()
      set({ state: 'error', error: 'The search engine did not start in time.', log: tail() })
    } else if (status.state === 'starting') {
      set({ state: 'error', error: 'The search engine could not start.', log: tail() })
    }
  }

  function start() {
    if (status.state === 'ready' && child) return Promise.resolve()
    if (!starting) starting = doStart().finally(() => (starting = null))
    return starting
  }

  async function stop() {
    const proc = child
    if (!proc) {
      if (status.state !== 'stopped') set({ state: 'stopped' })
      return
    }
    set({ state: 'stopping' })
    const gone = new Promise((r) => proc.once('exit', r))
    await killTree(proc.pid)
    await Promise.race([gone, delay(5000)])
    child = null
    fs.rmSync(pidFile, { force: true })
    set({ state: 'stopped' })
  }

  async function restart() {
    restarts = 0
    await stop()
    return start()
  }

  function killSync() {
    if (!child?.pid) return
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } catch {}
    fs.rmSync(pidFile, { force: true })
  }

  return { start, stop, restart, killSync, getStatus: () => status, logFile }
}

module.exports = {
  ENGINES,
  searchRuntimeStatus,
  ensureSearchRuntime,
  removeSearchRuntime,
  createSearchEngine,
  settingsYaml,
}
