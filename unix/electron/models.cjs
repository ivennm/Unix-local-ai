// Model files: what's in a models folder, and downloading models through Ollama's /api/pull.
const fs = require('node:fs/promises')
const path = require('node:path')
const { importParts } = require('./ggufParts.cjs')

// Ollama model names found in a models folder, read from its manifest files.
// Used only to show "already installed" before Ollama runs; once it runs, /api/tags is the truth.
// Ollama 0.40 writes manifests-v2/<host>/...; older versions wrote manifests/<host>/....
async function listModelsOnDisk(dir) {
  const names = new Set()
  for (const sub of ['manifests', 'manifests-v2']) {
    const root = path.join(dir, sub)
    let files = []
    try {
      files = await fs.readdir(root, { recursive: true, withFileTypes: true })
    } catch {
      continue
    }
    for (const f of files) {
      if (!f.isFile()) continue
      const rel = path.relative(root, path.join(f.parentPath ?? f.path, f.name)).split(path.sep)
      if (rel.length < 3) continue
      const [host, ...rest] = rel
      const tag = rest.pop()
      let repo = rest.join('/')
      if (host === 'registry.ollama.ai' || host === 'ollama.com') {
        if (repo.startsWith('library/')) repo = repo.slice('library/'.length)
        names.add(`${repo}:${tag}`)
      } else {
        names.add(`${host}/${repo}:${tag}`)
      }
    }
  }
  return [...names]
}

/**
 * One download at a time (they share the same connection), queued.
 * Snapshot per model: { state: 'queued' | 'downloading' | 'done' | 'error' | 'cancelled', status, completed, total, error }
 */
// getEntry(model) → the catalog entry, for models published as split GGUF files (entry.ggufParts), which
// are downloaded and imported by ggufParts.cjs instead of /api/pull. getModelsDir() → where the parts go.
function createPuller({ url, onChange, onPendingChange, getEntry = () => null, getModelsDir = () => null }) {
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
    onPendingChange(pending())
    emit(true)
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
    onPendingChange(pending())
    emit(true)
  }

  async function next() {
    if (active || !queue.length) return
    const model = queue.shift()
    const job = jobs.get(model)
    active = model
    controller = new AbortController()
    job.state = 'downloading'
    job.status = 'Starting…'
    emit(true)
    try {
      await pullOne(model, job, controller.signal)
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
      onPendingChange(pending())
      emit(true)
      next()
    }
  }

  // Streams NDJSON: {status, digest, total, completed}. A model has several layers; sum them.
  async function pullOne(model, job, signal) {
    const entry = getEntry(model)
    if (entry?.ggufParts) {
      const modelsDir = getModelsDir()
      if (!modelsDir) throw new Error('Choose a models folder first.')
      return importParts({ entry, ollamaUrl: url, modelsDir, job, emit, signal })
    }
    const r = await fetch(`${url}/api/pull`, {
      method: 'POST',
      body: JSON.stringify({ model, stream: true }),
      signal,
    })
    if (!r.ok) throw new Error(`Ollama /api/pull: HTTP ${r.status}`)
    const layers = new Map()
    const decoder = new TextDecoder()
    let buf = ''
    for await (const chunk of r.body) {
      buf += decoder.decode(chunk, { stream: true })
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        const j = JSON.parse(line)
        if (j.error) throw new Error(j.error)
        if (j.digest && j.total) layers.set(j.digest, { total: j.total, completed: j.completed || 0 })
        let total = 0
        let completed = 0
        for (const l of layers.values()) {
          total += l.total
          completed += l.completed
        }
        job.total = total
        job.completed = completed
        job.status = j.status?.startsWith('pulling ') ? 'Downloading' : j.status || job.status
        if (j.status === 'success') return
        emit()
      }
    }
    throw new Error('The download ended early.')
  }

  return { start, cancel, snapshot, pending }
}

module.exports = { listModelsOnDisk, createPuller }
