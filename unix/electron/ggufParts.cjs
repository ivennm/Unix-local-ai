// Models published as split GGUF files (model-00001-of-00002.gguf, …), which Ollama can't pull or import as
// they are. Unix downloads the parts (resumable, SHA-256 checked), joins them into one GGUF the way
// llama.cpp's gguf-split --merge does, and streams the joined file straight into Ollama (/api/blobs, then
// /api/create), so the full model is never written to disk a second time outside Ollama's own folder.
//
// The join is computed twice: once to get its SHA-256 (Ollama needs the digest before the upload), then again
// while uploading. Reading the parts twice is quicker than writing and re-reading a 30 GB file.
//
// Catalog entry: ggufParts: [{ url, name, size, sha256 }], in order. entry.model is the Ollama name it gets.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const { download } = require('./runtime.cjs')

// ---------- Reading a GGUF header ----------
// https://github.com/ggml-org/ggml/blob/master/docs/gguf.md
const GGUF_MAGIC = 0x46554747 // "GGUF", little-endian
const SCALAR = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 } // value type → bytes
const STRING = 8
const ARRAY = 9

class OutOfData extends Error {}

class Cursor {
  constructor(buf) {
    this.buf = buf
    this.pos = 0
  }
  need(n) {
    if (this.pos + n > this.buf.length) throw new OutOfData()
  }
  u32() {
    this.need(4)
    const v = this.buf.readUInt32LE(this.pos)
    this.pos += 4
    return v
  }
  u64() {
    this.need(8)
    const v = this.buf.readBigUInt64LE(this.pos)
    this.pos += 8
    return Number(v)
  }
  str() {
    const n = this.u64()
    this.need(n)
    const s = this.buf.toString('utf8', this.pos, this.pos + n)
    this.pos += n
    return s
  }
  skipValue(type) {
    if (type === STRING) {
      const n = this.u64()
      this.need(n)
      this.pos += n
    } else if (type === ARRAY) {
      const inner = this.u32()
      const count = this.u64()
      if (inner === STRING || inner === ARRAY) for (let i = 0; i < count; i++) this.skipValue(inner)
      else {
        const size = SCALAR[inner]
        if (!size) throw new Error(`Unknown GGUF value type ${inner}`)
        this.need(size * count)
        this.pos += size * count
      }
    } else {
      const size = SCALAR[type]
      if (!size) throw new Error(`Unknown GGUF value type ${type}`)
      this.need(size)
      this.pos += size
    }
  }
}

// → { version, kvs: [{ key, raw }], alignment, tensors: [{ name, dims, type, offset }], dataStart, fileSize }
// raw is the whole key/value record as bytes, copied as is into the joined file.
async function readHeader(file) {
  const fh = await fsp.open(file, 'r')
  try {
    const fileSize = (await fh.stat()).size
    // The header of a big model's first part is a few MB (the tokenizer); read more until it all fits.
    for (let len = 8 << 20; ; len *= 2) {
      const buf = Buffer.alloc(Math.min(len, fileSize))
      await fh.read(buf, 0, buf.length, 0)
      try {
        return { ...parseHeader(buf), fileSize }
      } catch (e) {
        if (!(e instanceof OutOfData) || buf.length >= fileSize) throw e instanceof OutOfData ? new Error(`${path.basename(file)} is not a complete GGUF file.`) : e
      }
    }
  } finally {
    await fh.close()
  }
}

function parseHeader(buf) {
  const c = new Cursor(buf)
  if (c.u32() !== GGUF_MAGIC) throw new Error('Not a GGUF file.')
  const version = c.u32()
  if (version < 2) throw new Error(`GGUF version ${version} is too old.`)
  const nTensors = c.u64()
  const nKv = c.u64()
  const kvs = []
  let alignment = 32
  for (let i = 0; i < nKv; i++) {
    const start = c.pos
    const key = c.str()
    const type = c.u32()
    if (key === 'general.alignment' && type === 4) {
      c.need(4)
      alignment = buf.readUInt32LE(c.pos)
    }
    c.skipValue(type)
    kvs.push({ key, raw: buf.subarray(start, c.pos) })
  }
  const tensors = []
  for (let i = 0; i < nTensors; i++) {
    const name = c.str()
    const nDims = c.u32()
    const dims = []
    for (let d = 0; d < nDims; d++) dims.push(c.u64())
    const type = c.u32()
    const offset = c.u64()
    tensors.push({ name, dims, type, offset })
  }
  const dataStart = alignUp(c.pos, alignment)
  return { version, kvs, alignment, tensors, dataStart }
}

const alignUp = (n, a) => Math.ceil(n / a) * a

// ---------- Joining ----------

// The joined file's layout: its header bytes, and the byte ranges of the parts that follow it, in order.
// The split.* keys are dropped. Each tensor keeps its bytes (with the zero padding after it), at a new offset.
async function planJoin(files) {
  const heads = []
  for (const f of files) heads.push(await readHeader(f))
  const first = heads[0]
  const alignment = first.alignment
  if (heads.some((h) => h.alignment !== alignment)) throw new Error('The model parts use different alignments.')

  const kvs = first.kvs.filter((kv) => !kv.key.startsWith('split.'))
  const infos = []
  const ranges = [] // { file, start, length, pad }
  let offset = 0
  heads.forEach((h, i) => {
    const sorted = [...h.tensors].sort((a, b) => a.offset - b.offset)
    sorted.forEach((t, k) => {
      const end = k + 1 < sorted.length ? sorted[k + 1].offset : h.fileSize - h.dataStart
      const length = end - t.offset
      const pad = alignUp(length, alignment) - length
      infos.push({ ...t, offset })
      ranges.push({ file: files[i], start: h.dataStart + t.offset, length, pad })
      offset += length + pad
    })
  })

  const parts = []
  const u32 = (v) => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(v)
    parts.push(b)
  }
  const u64 = (v) => {
    const b = Buffer.alloc(8)
    b.writeBigUInt64LE(BigInt(v))
    parts.push(b)
  }
  const str = (s) => {
    const b = Buffer.from(s, 'utf8')
    u64(b.length)
    parts.push(b)
  }
  u32(GGUF_MAGIC)
  u32(first.version)
  u64(infos.length)
  u64(kvs.length)
  for (const kv of kvs) parts.push(kv.raw)
  for (const t of infos) {
    str(t.name)
    u32(t.dims.length)
    for (const d of t.dims) u64(d)
    u32(t.type)
    u64(t.offset)
  }
  let header = Buffer.concat(parts)
  header = Buffer.concat([header, Buffer.alloc(alignUp(header.length, alignment) - header.length)])
  const size = header.length + ranges.reduce((n, r) => n + r.length + r.pad, 0)
  return { header, ranges, size, tensors: infos.length }
}

// The joined file as a stream of chunks.
async function* joined(plan, signal) {
  yield plan.header
  for (const r of plan.ranges) {
    if (r.length > 0) {
      for await (const chunk of fs.createReadStream(r.file, { start: r.start, end: r.start + r.length - 1, highWaterMark: 8 << 20 })) {
        if (signal?.aborted) throw new Error('Cancelled')
        yield chunk
      }
    }
    if (r.pad) yield Buffer.alloc(r.pad)
  }
}

// ---------- Into Ollama ----------

function postBlob(ollamaUrl, digest, plan, { onProgress, signal }) {
  const u = new URL(`/api/blobs/sha256:${digest}`, ollamaUrl)
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'Content-Length': plan.size } },
      (res) => {
        let body = ''
        res.on('data', (d) => (body += d))
        res.on('end', () => (res.statusCode < 300 ? resolve() : reject(new Error(`Ollama didn't take the model: ${body.trim() || `HTTP ${res.statusCode}`}`))))
      }
    )
    req.on('error', reject)
    const abort = () => req.destroy(new Error('Cancelled'))
    signal?.addEventListener('abort', abort, { once: true })
    ;(async () => {
      let sent = 0
      try {
        for await (const chunk of joined(plan, signal)) {
          if (!req.write(chunk)) await new Promise((r) => req.once('drain', r))
          sent += chunk.length
          onProgress(sent)
        }
        req.end()
      } catch (e) {
        req.destroy(e)
        reject(e)
      }
    })()
  })
}

async function createModel(ollamaUrl, name, digest, signal) {
  const r = await fetch(`${ollamaUrl}/api/create`, {
    method: 'POST',
    body: JSON.stringify({ model: name, files: { 'model.gguf': `sha256:${digest}` }, stream: false }),
    signal,
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw new Error(`Ollama couldn't add the model: ${j.error || `HTTP ${r.status}`}`)
}

/**
 * Download, join and import one ggufParts entry. job is the puller's job object; emit() reports it.
 * Parts go to <modelsDir>\downloads\<entry.id>\ and are deleted once the model is in Ollama.
 */
async function importParts({ entry, ollamaUrl, modelsDir, job, emit, signal }) {
  const dir = path.join(modelsDir, 'downloads', entry.id)
  await fsp.mkdir(dir, { recursive: true })
  const total = entry.ggufParts.reduce((n, p) => n + p.size, 0)
  const step = (status, completed) => {
    job.status = status
    job.total = total
    job.completed = Math.min(completed, total)
    emit()
  }

  // 1. The parts (a finished part is kept, so a cancelled download resumes where it stopped).
  const files = []
  let before = 0
  for (const [i, p] of entry.ggufParts.entries()) {
    const file = path.join(dir, p.name)
    files.push(file)
    const done = fs.existsSync(file) && fs.statSync(file).size === p.size
    if (!done) {
      await download(p.url, file, {
        sha256: p.sha256,
        signal,
        onProgress: ({ completed }) => step(`Downloading part ${i + 1} of ${entry.ggufParts.length}`, before + completed),
      })
    }
    before += p.size
  }

  // 2. Join (in memory, as a plan) and fingerprint.
  step('Preparing the model (step 2 of 3)', 0)
  const plan = await planJoin(files)
  const hash = crypto.createHash('sha256')
  let read = 0
  let last = 0
  for await (const chunk of joined(plan, signal)) {
    hash.update(chunk)
    read += chunk.length
    if (Date.now() - last > 250) {
      last = Date.now()
      step('Preparing the model (step 2 of 3)', (read / plan.size) * total)
    }
  }
  const digest = hash.digest('hex')

  // 3. Into Ollama, then name it.
  step('Adding it to Ollama (step 3 of 3)', 0)
  await postBlob(ollamaUrl, digest, plan, {
    signal,
    onProgress: (sent) => {
      if (Date.now() - last > 250) {
        last = Date.now()
        step('Adding it to Ollama (step 3 of 3)', (sent / plan.size) * total)
      }
    },
  })
  await createModel(ollamaUrl, entry.model, digest, signal)
  await fsp.rm(dir, { recursive: true, force: true })
}

module.exports = { importParts, planJoin, joined, readHeader }
