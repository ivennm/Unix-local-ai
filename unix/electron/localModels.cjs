// Model files the user put in the models folder that aren't in the catalog: an image/video model in
// <models>\comfyui\diffusion_models is recognised from its header (never by running it) and offered like a catalog
// one. What Unix can't run is reported with the reason, so nothing in the folder is silently missing.
// Chat models need nothing here: Ollama lists every one it has.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')

const PREFIX = 'file:' // entry.model of a found file: "file:my-model.safetensors"
const MODEL_FILE = /\.(safetensors|sft|gguf|ckpt)$/i
const MODEL_DIRS = ['diffusion_models', 'unet'] // ComfyUI's loader reads both
const OLLAMA_DIRS = new Set(['blobs', 'manifests', 'manifests-v2', 'metadata', 'downloads', 'comfyui', 'voice'])
const MAX_HEADER = 64 * 1024 * 1024

// What each kind needs next to it: any one of the text encoders, and the VAE.
const KINDS = {
  'z-image': { feature: 'image', clips: ['qwen_3_4b.safetensors', 'qwen_3_4b_fp8_mixed.safetensors'], vae: 'ae.safetensors', from: 'Z-Image Turbo' },
  wan: { feature: 'video', clips: ['umt5_xxl_fp8_e4m3fn_scaled.safetensors'], vae: 'wan2.2_vae.safetensors', from: 'Wan 2.2' },
}

// { keys → shape } and the size the file should have, from the JSON at the start of a .safetensors file.
async function readHeader(file) {
  const h = await fsp.open(file, 'r')
  try {
    const len = Buffer.alloc(8)
    if ((await h.read(len, 0, 8, 0)).bytesRead < 8) throw new Error('incomplete')
    const n = Number(len.readBigUInt64LE())
    if (!n || n > MAX_HEADER) throw new Error('not a safetensors file')
    const buf = Buffer.alloc(n)
    if ((await h.read(buf, 0, n, 8)).bytesRead < n) throw new Error('incomplete')
    const json = JSON.parse(buf.toString('utf8'))
    const shapes = {}
    let end = 0
    for (const [k, t] of Object.entries(json)) {
      if (k === '__metadata__') continue
      shapes[k.replace(/^(model\.)?diffusion_model\./, '')] = t.shape
      end = Math.max(end, t.data_offsets[1])
    }
    return { shapes, bytes: 8 + n + end }
  } finally {
    await h.close()
  }
}

// Which family the weights belong to. Sizes matter: Lumina 2 has the same layer names as Z-Image, and the other
// Wan models have a different number of channels.
function kindOf(shapes) {
  const is = (k, dims) => dims.every((d, i) => shapes[k]?.[i] === d)
  if (is('cap_embedder.1.weight', [3840, 2560]) && is('x_embedder.weight', [3840, 64])) return 'z-image'
  if (is('patch_embedding.weight', [3072, 48])) return 'wan'
  return null
}

async function listFiles(dir) {
  const all = await fsp.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  return all.filter((f) => f.isFile() && MODEL_FILE.test(f.name)).map((f) => path.join(f.parentPath ?? f.path, f.name))
}

// Returns { models: [catalog-like entries], unknown: [{ name, sizeGb, reason }] }.
function createLocalModels({ getModelsDir, catalog }) {
  const known = new Set(catalog.models.flatMap((m) => (m.files || []).map((f) => `${f.dir}/${f.name}`.toLowerCase())))
  const cache = new Map() // path → { key: size+date, kind | error }

  async function inspect(file, st) {
    const key = `${st.size}:${st.mtimeMs}`
    const hit = cache.get(file)
    if (hit?.key === key) return hit
    const r = { key, kind: null, error: null }
    if (/\.(safetensors|sft)$/i.test(file)) {
      try {
        const { shapes, bytes } = await readHeader(file)
        if (st.size < bytes) r.error = 'The file is incomplete, or still being copied.'
        else r.kind = kindOf(shapes)
      } catch {
        r.error = 'The file can’t be read. It may be incomplete or still being copied.'
      }
    }
    cache.set(file, r)
    return r
  }

  async function scan() {
    const root = getModelsDir()
    const comfy = path.join(root, 'comfyui')
    const models = []
    const unknown = []
    const sizeOf = (dir, name) => {
      try {
        return fs.statSync(path.join(comfy, dir, name)).size
      } catch {
        return 0
      }
    }
    for (const dir of MODEL_DIRS) {
      for (const file of await listFiles(path.join(comfy, dir))) {
        const name = path.relative(path.join(comfy, dir), file)
        if (known.has(`${dir}/${name}`.toLowerCase())) continue
        const st = await fsp.stat(file).catch(() => null)
        if (!st) continue
        const sizeGb = Math.round(st.size / 1e8) / 10
        const { kind, error } = await inspect(file, st)
        if (!kind) {
          unknown.push({ name, sizeGb, reason: error || 'Unix can’t run this kind of model yet. It runs Z-Image (6B) and Wan 2.2 (5B) models in .safetensors format.' })
          continue
        }
        const k = KINDS[kind]
        const clip = k.clips.find((c) => sizeOf('text_encoders', c))
        if (!clip || !sizeOf('vae', k.vae)) {
          unknown.push({ name, sizeGb, reason: `Needs the helper files that come with ${k.from}. Download ${k.from} above first.` })
          continue
        }
        // Few-step (distilled) models can't be told from the weights, only by name.
        const turbo = kind === 'z-image' && /turbo|lightning|distill|\b[48]-?steps?\b/i.test(name.replace(/_/g, ' '))
        models.push({
          id: PREFIX + name,
          model: PREFIX + name,
          feature: k.feature,
          name: path.basename(name).replace(MODEL_FILE, ''),
          sizeGb,
          minVramGb: 0,
          minRamGb: 0,
          verified: false,
          found: true,
          note:
            'Found in your models folder.' +
            (kind === 'z-image' ? (turbo ? ' Runs like Z-Image Turbo (8 steps).' : ' Uses 30 steps, so it’s slower than Turbo. If it’s a Turbo model, put “turbo” in the file name.') : ''),
          store: 'comfyui',
          comfy: { workflow: kind === 'wan' ? 'wan22-ti2v-5b' : turbo ? 'z-image-turbo' : 'z-image-30-steps', unet: name, clip, vae: k.vae },
          files: [
            { dir, name, size: st.size },
            { dir: 'text_encoders', name: clip, size: sizeOf('text_encoders', clip) },
            { dir: 'vae', name: k.vae, size: sizeOf('vae', k.vae) },
          ],
        })
      }
    }
    // All-in-one checkpoints, and model files left loose in the folder.
    const loose = await listFiles(path.join(comfy, 'checkpoints'))
    for (const e of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (e.isFile() && MODEL_FILE.test(e.name)) loose.push(path.join(root, e.name))
      else if (e.isDirectory() && !OLLAMA_DIRS.has(e.name.toLowerCase())) loose.push(...(await listFiles(path.join(root, e.name))))
    }
    for (const file of loose) {
      const st = await fsp.stat(file).catch(() => null)
      if (!st) continue
      unknown.push({
        name: path.relative(root, file),
        sizeGb: Math.round(st.size / 1e8) / 10,
        reason: /\.gguf$/i.test(file)
          ? 'A chat model file has to be added to Ollama before Unix can use it (ollama create).'
          : 'Put image and video models in comfyui\\diffusion_models inside the models folder.',
      })
    }
    return { models, unknown }
  }

  // Only the model file itself: its helper files are shared with other models.
  async function remove(model) {
    const entry = (await scan()).models.find((m) => m.model === model)
    if (!entry) return { ok: false, error: 'The file is not there any more.' }
    await fsp.rm(path.join(getModelsDir(), 'comfyui', entry.files[0].dir, entry.files[0].name), { force: true })
    return { ok: true }
  }

  return { scan, remove, isFound: (model) => String(model).startsWith(PREFIX) }
}

module.exports = { createLocalModels, kindOf, readHeader }
