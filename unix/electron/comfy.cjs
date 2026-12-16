// ComfyUI: image and video generation.
// - Runtime: the ComfyUI portable build (pinned in comfy-runtime.json), downloaded into <userData>\runtime\comfyui
//   the first time an image/video model is downloaded.
// - Process: started only when something is generated, stopped with the app (whole process tree).
// - Models: <models folder>\comfyui\<diffusion_models|text_encoders|vae>\ (downloaded by downloads.cjs).
const { spawn, execFile } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { download, extract } = require('./runtime.cjs')
const PINNED = require('./comfy-runtime.json')

const HOST = '127.0.0.1'
const PORT = 8189
const URL = `http://${HOST}:${PORT}`
const READY_TIMEOUT_MS = 180000 // first start compiles/caches a lot

const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (file, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 1 << 24, ...opts }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || err?.message || '') })
    )
  })

// ---------- Runtime (download + unpack) ----------

const comfyDir = (userData) => path.join(userData, 'runtime', 'comfyui')
const versionFile = (userData) => path.join(comfyDir(userData), 'unix-runtime-version.txt')
const pythonExe = (userData) => path.join(comfyDir(userData), 'python_embeded', 'python.exe')

function comfyRuntimeStatus(userData) {
  let version = null
  try {
    version = fs.readFileSync(versionFile(userData), 'utf8').trim()
  } catch {}
  return {
    installed: version === PINNED.version && fs.existsSync(pythonExe(userData)),
    version,
    wanted: PINNED.version,
    sizeBytes: PINNED.sizeBytes,
  }
}

let runtimeJob = null
// onProgress({ stage: 'downloading' | 'unpacking' | 'done', completed, total })
function ensureComfyRuntime(userData, { onProgress = () => {}, signal } = {}) {
  if (comfyRuntimeStatus(userData).installed) return Promise.resolve()
  if (runtimeJob) return runtimeJob
  runtimeJob = (async () => {
    const base = path.join(userData, 'runtime')
    await fsp.mkdir(base, { recursive: true })
    const archive = path.join(base, `comfyui-${PINNED.version}.7z`)
    if (!fs.existsSync(archive)) {
      await download(PINNED.url, archive, {
        sha256: PINNED.sha256,
        signal,
        onProgress: (p) => onProgress({ stage: 'downloading', ...p }),
      })
    }
    onProgress({ stage: 'unpacking' })
    const tmp = path.join(base, 'comfyui.tmp')
    await fsp.rm(tmp, { recursive: true, force: true })
    await fsp.mkdir(tmp, { recursive: true })
    await extract(archive, tmp)
    // The archive holds one top folder (ComfyUI_windows_portable).
    let top = tmp
    if (!fs.existsSync(path.join(tmp, 'python_embeded'))) {
      const sub = (await fsp.readdir(tmp, { withFileTypes: true })).find(
        (d) => d.isDirectory() && fs.existsSync(path.join(tmp, d.name, 'python_embeded'))
      )
      if (!sub) throw new Error('The ComfyUI download did not contain python_embeded.')
      top = path.join(tmp, sub.name)
    }
    const final = comfyDir(userData)
    await fsp.rm(final, { recursive: true, force: true })
    await fsp.rename(top, final)
    await fsp.rm(tmp, { recursive: true, force: true })
    await fsp.writeFile(versionFile(userData), PINNED.version)
    await fsp.rm(archive, { force: true })
    onProgress({ stage: 'done' })
  })().finally(() => {
    runtimeJob = null
  })
  return runtimeJob
}

// ---------- Process ----------

function createComfy({ userData, getModelsDir, onStatus }) {
  const pidFile = path.join(userData, 'comfyui.pid')
  const logFile = path.join(userData, 'logs', 'comfyui.log')
  const work = path.join(userData, 'comfy')
  let child = null
  let status = { state: 'stopped', url: URL, version: PINNED.version }
  let starting = null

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

  async function ping() {
    try {
      const r = await fetch(`${URL}/system_stats`, { signal: AbortSignal.timeout(1500) })
      return r.ok
    } catch {
      return false
    }
  }


  async function doStart() {
    if (!comfyRuntimeStatus(userData).installed) {
      set({ state: 'error', error: 'The image engine (ComfyUI) is not installed. Download an image or video model first.' })
      return
    }
    set({ state: 'starting', error: null, log: null })
    // Leftover from a crash (normally the job object already ended it with the app).
    try {
      const old = Number(fs.readFileSync(pidFile, 'utf8').trim())
      if (old) await killTree(old)
    } catch {}
    fs.rmSync(pidFile, { force: true })

    // Model files live in the user's models folder (<models>\comfyui\<diffusion_models|text_encoders|vae>).
    const modelsDir = path.join(getModelsDir(), 'comfyui')
    await fsp.mkdir(modelsDir, { recursive: true })
    for (const d of ['output', 'input', 'temp']) await fsp.mkdir(path.join(work, d), { recursive: true })
    await fsp.mkdir(path.dirname(logFile), { recursive: true })
    try {
      if (fs.statSync(logFile).size > 5 * 1024 * 1024) fs.rmSync(logFile)
    } catch {}
    const logFd = fs.openSync(logFile, 'a')
    fs.writeSync(logFd, `\n--- ${new Date().toISOString()} starting ComfyUI ${PINNED.version} on ${URL} ---\n`)

    const args = [
      '-s',
      path.join('ComfyUI', 'main.py'),
      '--windows-standalone-build',
      '--disable-auto-launch',
      '--listen', HOST,
      '--port', String(PORT),
      '--models-directory', modelsDir,
      '--output-directory', path.join(work, 'output'),
      '--input-directory', path.join(work, 'input'),
      '--temp-directory', path.join(work, 'temp'),
    ]
    const proc = spawn(pythonExe(userData), args, {
      cwd: comfyDir(userData),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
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
      if (child === proc) {
        child = null
        if (!['stopping', 'stopped'].includes(status.state)) {
          set({ state: 'error', error: `The image engine stopped unexpectedly (exit code ${code}).`, log: tail() })
        }
      }
    })
    if (proc.pid) fs.writeFileSync(pidFile, String(proc.pid))

    const deadline = Date.now() + READY_TIMEOUT_MS
    while (Date.now() < deadline && !exited) {
      if (await ping()) {
        set({ state: 'ready' })
        return
      }
      await delay(500)
    }
    if (!exited) {
      await stop()
      set({ state: 'error', error: 'The image engine did not start in time.', log: tail() })
    } else if (status.state === 'starting') {
      set({ state: 'error', error: 'The image engine could not start.', log: tail() })
    }
  }

  function start() {
    if (status.state === 'ready' && child) return Promise.resolve()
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

  function killSync() {
    if (!child?.pid) return
    try {
      require('node:child_process').execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
    } catch {}
  }

  // Release VRAM so a chat model can load (ComfyUI keeps models cached otherwise).
  async function free() {
    if (status.state !== 'ready') return
    await fetch(`${URL}/free`, { method: 'POST', body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => {})
  }

  async function interrupt() {
    if (status.state !== 'ready') return
    await fetch(`${URL}/interrupt`, { method: 'POST' }).catch(() => {})
  }

  /**
   * Queue an API-format workflow and wait for it. onProgress({ stage, value, max, node }).
   * Returns the output files as absolute paths in ComfyUI's output folder.
   */
  async function runWorkflow(workflow, { onProgress = () => {} } = {}) {
    await start()
    if (status.state !== 'ready') throw new Error(status.error || 'The image engine is not running.')
    const clientId = crypto.randomUUID()
    let ws = null
    let finish
    const finished = new Promise((resolve, reject) => (finish = { resolve, reject }))
    let promptId = null
    try {
      ws = new WebSocket(`ws://${HOST}:${PORT}/ws?clientId=${clientId}`)
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true })
        ws.addEventListener('error', reject, { once: true })
      })
      ws.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string') return // binary = live previews
        let m
        try {
          m = JSON.parse(ev.data)
        } catch {
          return
        }
        const d = m.data || {}
        if (promptId && d.prompt_id && d.prompt_id !== promptId) return
        if (m.type === 'progress') onProgress({ stage: 'sampling', value: d.value, max: d.max })
        else if (m.type === 'executing' && d.node) onProgress({ stage: 'running', node: workflow[d.node]?.class_type })
        else if (m.type === 'executing' && d.node === null) finish.resolve()
        else if (m.type === 'execution_success') finish.resolve()
        else if (m.type === 'execution_error') finish.reject(new Error(d.exception_message || 'Generation failed.'))
        else if (m.type === 'execution_interrupted') finish.reject(new Error('Stopped.'))
      })
    } catch {
      ws = null // fall back to polling /history below
    }

    const r = await fetch(`${URL}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    })
    const body = await r.json().catch(() => ({}))
    if (!r.ok) {
      const nodeErr = Object.values(body.node_errors || {})[0]?.errors?.[0]
      ws?.close()
      throw new Error(nodeErr ? `${nodeErr.message}: ${nodeErr.details}` : body.error?.message || `ComfyUI: HTTP ${r.status}`)
    }
    promptId = body.prompt_id
    onProgress({ stage: 'queued' })

    try {
      if (ws) await finished
      // Poll history (also confirms completion when the socket missed it).
      for (;;) {
        const h = await (await fetch(`${URL}/history/${promptId}`)).json().catch(() => ({}))
        const item = h[promptId]
        if (item?.status?.status_str === 'error') {
          const msg = item.status.messages?.find((x) => x[0] === 'execution_error')?.[1]?.exception_message
          throw new Error(msg || 'Generation failed.')
        }
        if (item?.status?.completed || item?.outputs) {
          const files = []
          for (const out of Object.values(item.outputs || {})) {
            for (const list of Object.values(out)) {
              if (!Array.isArray(list)) continue
              for (const f of list) {
                if (f && f.filename && f.type === 'output') {
                  files.push(path.join(work, 'output', f.subfolder || '', f.filename))
                }
              }
            }
          }
          return files
        }
        await delay(1000)
      }
    } finally {
      ws?.close()
    }
  }

  // Video → GIF with ComfyUI's own Python (PyAV + Pillow), so no separate ffmpeg is needed.
  async function toGif(videoPath, gifPath) {
    const script = [
      'import sys, av',
      'from PIL import Image',
      'src, dst = sys.argv[1], sys.argv[2]',
      'c = av.open(src); s = c.streams.video[0]',
      'fps = float(s.average_rate or 24); step = max(1, round(fps / 12))',
      'frames = []',
      'for i, f in enumerate(c.decode(s)):',
      '    if i % step: continue',
      '    im = f.to_image(); w = 480; h = round(im.height * w / im.width)',
      '    frames.append(im.resize((w, h), Image.LANCZOS).convert("P", palette=Image.ADAPTIVE, colors=256))',
      'frames[0].save(dst, save_all=True, append_images=frames[1:], duration=round(1000 * step / fps), loop=0, optimize=True)',
    ].join('\n')
    const r = await run(pythonExe(userData), ['-s', '-c', script, videoPath, gifPath], { cwd: comfyDir(userData) })
    if (!r.ok) throw new Error('Could not make the GIF: ' + r.stderr.trim().split('\n').pop())
    return gifPath
  }

  return { start, stop, killSync, free, interrupt, runWorkflow, toGif, getStatus: () => status, logFile }
}

// ---------- Workflows ----------

const ASPECTS = {
  image: { square: [1024, 1024], wide: [1280, 720], tall: [720, 1280] },
  video: { wide: [1280, 704], tall: [704, 1280], square: [960, 960] },
}
// Wan needs 4n+1 frames at 24 fps.
const FRAMES = { 2: 49, 3: 73, 5: 121 }

function buildWorkflow(entry, { prompt, aspect = 'square', seconds = 3, seed }) {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, 'workflows', `${entry.comfy.workflow}.json`), 'utf8'))
  const s = Number.isInteger(seed) ? seed : Math.floor(Math.random() * 2 ** 48)
  if (['z-image-turbo', 'z-image-30-steps'].includes(entry.comfy.workflow)) {
    const [w, h] = ASPECTS.image[aspect] || ASPECTS.image.square
    wf['57:27'].inputs.text = prompt
    Object.assign(wf['57:13'].inputs, { width: w, height: h })
    wf['57:3'].inputs.seed = s
    wf['57:28'].inputs.unet_name = entry.comfy.unet
    wf['57:30'].inputs.clip_name = entry.comfy.clip
    wf['57:29'].inputs.vae_name = entry.comfy.vae
  } else if (entry.comfy.workflow === 'wan22-ti2v-5b') {
    const [w, h] = ASPECTS.video[aspect] || ASPECTS.video.wide
    wf['6'].inputs.text = prompt
    Object.assign(wf['55'].inputs, { width: w, height: h, length: FRAMES[seconds] || FRAMES[3] })
    wf['3'].inputs.seed = s
    wf['37'].inputs.unet_name = entry.comfy.unet
    wf['38'].inputs.clip_name = entry.comfy.clip
    wf['39'].inputs.vae_name = entry.comfy.vae
  } else {
    throw new Error(`Unknown workflow ${entry.comfy.workflow}`)
  }
  return { workflow: wf, seed: s }
}

module.exports = {
  COMFY_URL: URL,
  comfyRuntimeStatus,
  ensureComfyRuntime,
  createComfy,
  buildWorkflow,
}
