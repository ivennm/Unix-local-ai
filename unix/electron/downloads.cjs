// Downloads for models that aren't Ollama models: image/video (ComfyUI) and voice (sherpa-onnx).
// A catalog entry has either
//   files:   [{ dir, name, url, size, sha256 }]           → <models>\<root>\<dir>\<name>
//   archive: { url, size, sha256, folder, check: [...] }  → unpacked to <models>\<root>\<folder>\
// where root is entry.store ('comfyui' or 'voice'). The engine the entry needs (ComfyUI, sherpa-onnx) is
// installed first if it's missing, and counted in the job's progress.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { download, extract } = require('./runtime.cjs')

const storeDir = (modelsDir, entry) => path.join(modelsDir, entry.store)
const filePath = (modelsDir, entry, f) => path.join(storeDir(modelsDir, entry), f.dir, f.name)
const archiveDir = (modelsDir, entry) => path.join(storeDir(modelsDir, entry), entry.archive.folder)

function sizeIs(p, size) {
  try {
    return fs.statSync(p).size === size
  } catch {
    return false
  }
}

function entryReady(modelsDir, entry) {
  if (entry.files) return entry.files.every((f) => sizeIs(filePath(modelsDir, entry, f), f.size))
  if (entry.archive) return entry.archive.check.every((n) => fs.existsSync(path.join(archiveDir(modelsDir, entry), n)))
  return false
}

// Catalog model names (entry.model) that are fully on disk.
const installedFileModels = (modelsDir, catalog) =>
  catalog.models.filter((m) => (m.files || m.archive) && entryReady(modelsDir, m)).map((m) => m.model)

// Delete an entry's files, except ones another installed entry still uses (e.g. the shared VAE).
async function deleteEntry(modelsDir, entry, catalog) {
  if (entry.archive) {
    await fsp.rm(archiveDir(modelsDir, entry), { recursive: true, force: true })
    return
  }
  const others = catalog.models.filter((m) => m.files && m.id !== entry.id && entryReady(modelsDir, m))
  const keep = new Set(others.flatMap((m) => m.files.map((f) => `${m.store}/${f.dir}/${f.name}`)))
  for (const f of entry.files) {
    if (keep.has(`${entry.store}/${f.dir}/${f.name}`)) continue
    await fsp.rm(filePath(modelsDir, entry, f), { force: true })
    await fsp.rm(filePath(modelsDir, entry, f) + '.part', { force: true })
  }
}

/**
 * Queue, same shape as the Ollama puller (models.cjs): jobs keyed by entry.model,
 * { state: 'queued' | 'downloading' | 'done' | 'error' | 'cancelled', status, completed, total, error }.
 * runtimeFor(entry) → { name, installed(), sizeBytes, ensure({ onProgress, signal }) } or null.
 */
function createFileQueue({ getModelsDir, getEntry, runtimeFor, onChange }) {
  const jobs = new Map()
  const queue = []
  let active = null
  let controller = null
  let lastEmit = 0

  const snapshot = () => Object.fromEntries([...jobs].map(([m, j]) => [m, { ...j }]))
  const emit = (force) => {
    const now = Date.now()
    if (!force && now - lastEmit < 250) return
    lastEmit = now
    onChange(snapshot())
  }
  const pending = () => [...jobs].filter(([, j]) => j.state === 'queued' || j.state === 'downloading').map(([m]) => m)

  function start(models) {
    for (const model of models) {
      const j = jobs.get(model)
      if (j && (j.state === 'queued' || j.state === 'downloading')) continue
      jobs.set(model, { state: 'queued', status: 'Waiting…', completed: 0, total: 0, error: null })
      queue.push(model)
    }
    if (models.length) emit(true)
    next()
  }

  function cancel(model) {
    const j = jobs.get(model)
    if (!j) return
    const i = queue.indexOf(model)
    if (i >= 0) queue.splice(i, 1)
    if (active === model) controller?.abort()
    j.state = 'cancelled'
    j.status = 'Skipped'
    emit(true)
  }

  async function next() {
    if (active || !queue.length) return
    const model = queue.shift()
    const job = jobs.get(model)
    active = model
    controller = new AbortController()
    job.state = 'downloading'
    emit(true)
    try {
      await runJob(getEntry(model), job, controller.signal)
      job.state = 'done'
      job.status = 'Done'
      job.completed = job.total
    } catch (e) {
      if (job.state !== 'cancelled') {
        job.state = 'error'
        job.error = String(e.message || e)
        job.status = 'Failed'
      }
    } finally {
      active = null
      controller = null
      emit(true)
      next()
    }
  }

  async function runJob(entry, job, signal) {
    if (!entry || !(entry.files || entry.archive)) throw new Error('Unknown model')
    const modelsDir = getModelsDir()
    const rt = runtimeFor(entry)
    const needRuntime = rt && !rt.installed()
    const runtimeBytes = needRuntime ? rt.sizeBytes : 0
    const files = entry.files ? entry.files.filter((f) => !sizeIs(filePath(modelsDir, entry, f), f.size)) : []
    const modelBytes = entry.files ? files.reduce((n, f) => n + f.size, 0) : entryReady(modelsDir, entry) ? 0 : entry.archive.size
    job.total = runtimeBytes + modelBytes
    let doneBytes = 0

    if (needRuntime) {
      job.status = `Downloading ${rt.name}`
      await rt.ensure({
        signal,
        onProgress: (p) => {
          if (p.stage === 'downloading') job.completed = p.completed
          if (p.stage === 'unpacking') {
            job.completed = runtimeBytes
            job.status = `Unpacking ${rt.name}`
          }
          emit()
        },
      })
      doneBytes = runtimeBytes
    }

    for (const f of files) {
      if (signal.aborted) throw new Error('Cancelled')
      const dest = filePath(modelsDir, entry, f)
      await fsp.mkdir(path.dirname(dest), { recursive: true })
      job.status = `Downloading ${f.name}`
      await download(f.url, dest, {
        sha256: f.sha256,
        signal,
        onProgress: (p) => {
          job.completed = doneBytes + p.completed
          emit()
        },
      })
      doneBytes += f.size
    }

    if (entry.archive && !entryReady(modelsDir, entry)) {
      const store = storeDir(modelsDir, entry)
      await fsp.mkdir(store, { recursive: true })
      const archive = path.join(store, `${entry.archive.folder}${path.extname(new URL(entry.archive.url).pathname)}.download`)
      job.status = `Downloading ${entry.name}`
      await download(entry.archive.url, archive, {
        sha256: entry.archive.sha256,
        signal,
        onProgress: (p) => {
          job.completed = doneBytes + p.completed
          emit()
        },
      })
      job.status = 'Unpacking…'
      emit(true)
      const tmp = path.join(store, `${entry.archive.folder}.tmp`)
      await fsp.rm(tmp, { recursive: true, force: true })
      await fsp.mkdir(tmp, { recursive: true })
      await extract(archive, tmp)
      // Archives hold one top folder named like entry.archive.folder.
      const inner = fs.existsSync(path.join(tmp, entry.archive.folder)) ? path.join(tmp, entry.archive.folder) : tmp
      await fsp.rm(archiveDir(modelsDir, entry), { recursive: true, force: true })
      await fsp.rename(inner, archiveDir(modelsDir, entry))
      await fsp.rm(tmp, { recursive: true, force: true })
      await fsp.rm(archive, { force: true })
      if (!entryReady(modelsDir, entry)) throw new Error('The download did not contain the expected model files.')
    }
  }

  return { start, cancel, snapshot, pending }
}

module.exports = { createFileQueue, installedFileModels, deleteEntry, entryReady, archiveDir }
