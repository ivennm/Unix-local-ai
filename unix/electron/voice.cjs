// Voice: speech-to-text (Parakeet) and text-to-speech (Kokoro) with the sherpa-onnx command-line tools.
// Both run on the CPU, one short-lived process per request (nothing stays running in the background).
// Runtime: <userData>\runtime\sherpa-onnx\bin (pinned in voice-runtime.json), downloaded with the first voice model.
// Models: <models folder>\voice\<folder>\ (see "archive" in catalog.json).
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { download, extract } = require('./runtime.cjs')
const PINNED = require('./voice-runtime.json')

const binDir = (userData) => path.join(userData, 'runtime', 'sherpa-onnx', 'bin')
const versionFile = (userData) => path.join(userData, 'runtime', 'sherpa-onnx', 'unix-runtime-version.txt')
const exe = (userData, name) => path.join(binDir(userData), name)
// Leave a couple of cores for the rest of the app.
const THREADS = String(Math.max(2, Math.min(8, os.cpus().length - 2)))

function voiceRuntimeStatus(userData) {
  let version = null
  try {
    version = fs.readFileSync(versionFile(userData), 'utf8').trim()
  } catch {}
  return {
    installed: version === PINNED.version && fs.existsSync(exe(userData, 'sherpa-onnx-offline.exe')),
    version,
    sizeBytes: PINNED.sizeBytes,
  }
}

let runtimeJob = null
function ensureVoiceRuntime(userData, { onProgress = () => {}, signal } = {}) {
  if (voiceRuntimeStatus(userData).installed) return Promise.resolve()
  if (runtimeJob) return runtimeJob
  runtimeJob = (async () => {
    const base = path.join(userData, 'runtime')
    await fsp.mkdir(base, { recursive: true })
    const archive = path.join(base, `sherpa-onnx-${PINNED.version}.tar.bz2`)
    if (!fs.existsSync(archive)) {
      await download(PINNED.url, archive, {
        sha256: PINNED.sha256,
        signal,
        onProgress: (p) => onProgress({ stage: 'downloading', ...p }),
      })
    }
    onProgress({ stage: 'unpacking' })
    const tmp = path.join(base, 'sherpa-onnx.tmp')
    await fsp.rm(tmp, { recursive: true, force: true })
    await fsp.mkdir(tmp, { recursive: true })
    await extract(archive, tmp)
    const top = (await fsp.readdir(tmp, { withFileTypes: true })).find(
      (d) => d.isDirectory() && fs.existsSync(path.join(tmp, d.name, 'bin', 'sherpa-onnx-offline.exe'))
    )
    if (!top) throw new Error('The voice engine download did not contain sherpa-onnx-offline.exe.')
    const final = path.join(base, 'sherpa-onnx')
    await fsp.rm(final, { recursive: true, force: true })
    await fsp.mkdir(final, { recursive: true })
    // Only the programs + onnxruntime are needed (not the headers and .lib files).
    await fsp.rename(path.join(tmp, top.name, 'bin'), binDir(userData))
    await fsp.rm(tmp, { recursive: true, force: true })
    await fsp.writeFile(versionFile(userData), PINNED.version)
    await fsp.rm(archive, { force: true })
    onProgress({ stage: 'done' })
  })().finally(() => {
    runtimeJob = null
  })
  return runtimeJob
}

// Running voice processes, so closing the app (or pressing stop) ends them.
const running = new Set()

function runTool(file, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { windowsHide: true, cwd: path.dirname(file) })
    running.add(p)
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    const t = setTimeout(() => p.kill(), timeoutMs)
    p.on('error', (e) => {
      clearTimeout(t)
      running.delete(p)
      reject(e)
    })
    p.on('exit', (code) => {
      clearTimeout(t)
      running.delete(p)
      if (code === 0) resolve(out)
      else reject(Object.assign(new Error(`exit code ${code}`), { output: out }))
    })
  })
}

function stopAll() {
  for (const p of running) p.kill()
  running.clear()
}

const lastLines = (s, n = 4) => String(s || '').trim().split(/\r?\n/).slice(-n).join('\n')

/** wavPath: 16 kHz mono 16-bit WAV. modelDir: unpacked Parakeet folder. Returns the text. */
async function transcribe(userData, modelDir, wavPath) {
  const m = (n) => path.join(modelDir, n)
  let out
  try {
    out = await runTool(exe(userData, 'sherpa-onnx-offline.exe'), [
      `--encoder=${m('encoder.int8.onnx')}`,
      `--decoder=${m('decoder.int8.onnx')}`,
      `--joiner=${m('joiner.int8.onnx')}`,
      `--tokens=${m('tokens.txt')}`,
      '--model-type=nemo_transducer',
      `--num-threads=${THREADS}`,
      wavPath,
    ])
  } catch (e) {
    throw new Error('Speech recognition failed: ' + lastLines(e.output || e.message))
  }
  // The result is printed as one JSON line: {"lang": "", ..., "text": " hello world", "timestamps": [...], ...}.
  // For longer clips the per-token arrays make it so long that the line gets split (about every 8 KB), so the
  // line can't be parsed as a whole: read the "text" field itself, which comes early.
  const found = /"text":\s*"((?:[^"\\]|\\.)*)"/.exec(out)
  if (found) {
    try {
      return String(JSON.parse(`"${found[1]}"`)).trim()
    } catch {
      return found[1].trim()
    }
  }
  throw new Error('Speech recognition returned no text. ' + lastLines(out))
}

/** Writes a WAV of `text` spoken by Kokoro voice `sid`. speed 1 = normal. */
async function speak(userData, modelDir, text, { sid = 3, speed = 1, outPath }) {
  const m = (n) => path.join(modelDir, n)
  const args = [
    `--kokoro-model=${m('model.int8.onnx')}`,
    `--kokoro-voices=${m('voices.bin')}`,
    `--kokoro-tokens=${m('tokens.txt')}`,
    `--kokoro-data-dir=${m('espeak-ng-data')}`,
    `--kokoro-dict-dir=${m('dict')}`,
    `--kokoro-lexicon=${m('lexicon-us-en.txt')},${m('lexicon-zh.txt')}`,
    `--kokoro-length-scale=${(1 / Math.min(2, Math.max(0.5, Number(speed) || 1))).toFixed(2)}`,
    `--num-threads=${THREADS}`,
    `--sid=${Number(sid) || 0}`,
    `--output-filename=${outPath}`,
    text,
  ]
  try {
    await runTool(exe(userData, 'sherpa-onnx-offline-tts.exe'), args)
  } catch (e) {
    throw new Error('Text to speech failed: ' + lastLines(e.output || e.message))
  }
  if (!fs.existsSync(outPath)) throw new Error('Text to speech produced no audio.')
  return outPath
}

// Plain text for reading aloud: no code blocks, markdown symbols or links.
function speakableText(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

module.exports = { voiceRuntimeStatus, ensureVoiceRuntime, transcribe, speak, speakableText, stopAll }
