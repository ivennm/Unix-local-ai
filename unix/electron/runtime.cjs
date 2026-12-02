// Downloads Unix's own copy of Ollama (pinned in runtime.json) into <userData>\runtime\ollama.
// Resumable, SHA-256 checked, extracted with Windows' built-in tar.exe.
const { execFile } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const PINNED = require('./runtime.json')

const runtimeDir = (userData) => path.join(userData, 'runtime', 'ollama')
const versionFile = (userData) => path.join(runtimeDir(userData), 'unix-runtime-version.txt')

function runtimeStatus(userData) {
  let version = null
  try {
    version = fs.readFileSync(versionFile(userData), 'utf8').trim()
  } catch {}
  const installed = version === PINNED.version && fs.existsSync(path.join(runtimeDir(userData), 'ollama.exe'))
  return { installed, version, wanted: PINNED.version, sizeBytes: PINNED.sizeBytes }
}

// Download url → dest, continuing a previous partial download (dest + '.part') if there is one.
async function download(url, dest, { sha256, onProgress, signal }) {
  const part = dest + '.part'
  let start = 0
  try {
    start = fs.statSync(part).size
  } catch {}

  let hash = crypto.createHash('sha256')
  if (start > 0) {
    for await (const chunk of fs.createReadStream(part)) hash.update(chunk)
  }

  let res = await fetch(url, { headers: start ? { Range: `bytes=${start}-` } : {}, signal })
  if (start > 0 && res.status !== 206) {
    // Server ignored the range (or the file changed): start over.
    start = 0
    hash = crypto.createHash('sha256')
    if (res.status === 416) res = await fetch(url, { signal })
  }
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`)

  const total = start + Number(res.headers.get('content-length') || 0)
  let completed = start
  let lastEmit = 0
  const out = fs.createWriteStream(part, { flags: start ? 'a' : 'w' })
  try {
    for await (const chunk of res.body) {
      hash.update(chunk)
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r))
      completed += chunk.length
      const now = Date.now()
      if (now - lastEmit > 250) {
        lastEmit = now
        onProgress({ completed, total })
      }
    }
  } finally {
    await new Promise((r) => out.end(r))
  }
  onProgress({ completed, total })

  const digest = hash.digest('hex')
  if (sha256 && digest !== sha256) {
    fs.rmSync(part, { force: true })
    throw new Error('The download was corrupted (checksum mismatch). Please try again.')
  }
  fs.renameSync(part, dest)
}

const tarExe = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')

function extract(zip, dir) {
  return new Promise((resolve, reject) => {
    execFile(tarExe(), ['-xf', zip, '-C', dir], { windowsHide: true, maxBuffer: 1 << 24 }, (err, _o, stderr) =>
      err ? reject(new Error(`Could not unpack Ollama: ${String(stderr || err.message).trim()}`)) : resolve()
    )
  })
}

/**
 * Make sure the pinned Ollama is installed. Skips work if it already is.
 * onProgress({ stage: 'downloading' | 'unpacking' | 'done', completed, total })
 * gpuVendor: GPU libraries for other vendors are deleted to save ~2 GB (none needed → CPU/Vulkan only).
 */
async function ensureRuntime(userData, { onProgress, signal, gpuVendor }) {
  if (runtimeStatus(userData).installed) {
    onProgress({ stage: 'done' })
    return
  }
  const base = path.join(userData, 'runtime')
  await fsp.mkdir(base, { recursive: true })
  const zip = path.join(base, `ollama-${PINNED.version}.zip`)

  if (!fs.existsSync(zip)) {
    await download(PINNED.url, zip, {
      sha256: PINNED.sha256,
      signal,
      onProgress: (p) => onProgress({ stage: 'downloading', ...p }),
    })
  }

  onProgress({ stage: 'unpacking' })
  const tmp = path.join(base, 'ollama.tmp')
  await fsp.rm(tmp, { recursive: true, force: true })
  await fsp.mkdir(tmp, { recursive: true })
  await extract(zip, tmp)
  if (!fs.existsSync(path.join(tmp, 'ollama.exe'))) throw new Error('The Ollama download did not contain ollama.exe.')

  // NVIDIA needs the CUDA libraries; everyone else can drop them (~2 GB).
  if (gpuVendor !== 'nvidia') {
    for (const d of ['cuda_v12', 'cuda_v13']) {
      await fsp.rm(path.join(tmp, 'lib', 'ollama', d), { recursive: true, force: true })
    }
  }

  const final = runtimeDir(userData)
  await fsp.rm(final, { recursive: true, force: true })
  await fsp.rename(tmp, final)
  await fsp.writeFile(versionFile(userData), PINNED.version)
  await fsp.rm(zip, { force: true })
  onProgress({ stage: 'done' })
}

module.exports = { ensureRuntime, runtimeStatus, PINNED, download, extract }
