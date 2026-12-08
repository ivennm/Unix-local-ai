// Attachments (files-plan.md, step 1): files the user adds to a chat are copied into the Files folder
// (default Documents\Unix\Files) under uploads\<yyyy-mm>\. The chat keeps only their names and paths; the page
// reads them back through unix-media:// (or the gateway's /__unix/media on a phone) and turns them into text and
// images for the model (src/attachments.js). The original file the user picked is never touched.
const path = require('node:path')
const fs = require('node:fs/promises')
const crypto = require('node:crypto')

const MAX_FILE_BYTES = 100 * 1024 * 1024 // per file; the gateway's own limit is lower for phones

// "My report (final).pdf" → safe on Windows, keeps the extension, at most 120 characters.
function safeName(name) {
  const base = String(name || 'file')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
  const ext = path.extname(base).slice(0, 12)
  const stem = base.slice(0, base.length - ext.length).slice(0, 120 - ext.length)
  return (stem || 'file') + ext
}

// A name that isn't taken yet in dir: "Essay.pdf", then "Essay (2).pdf", …
async function freeName(dir, name) {
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let k = 1; k < 1000; k++) {
    const candidate = k === 1 ? name : `${stem} (${k})${ext}`
    try {
      await fs.access(path.join(dir, candidate))
    } catch {
      return candidate
    }
  }
  return `${stem} ${Date.now()}${ext}`
}

// getDir: the Files folder now; getPastDirs: earlier ones (older chats keep their attachments there).
// getWorkspace(projectId): the project's working folder, or null (finished files then go to Files\output).
// recordCreate(projectId, fullPath): notes a file about to be made in a working folder, for Undo.
function createFiles({ getDir, getPastDirs = () => [], getWorkspace = async () => null, recordCreate = async () => null }) {
  const uploadsDir = () => path.join(getDir(), 'uploads')
  const allDirs = () => [getDir(), ...getPastDirs()].filter(Boolean)
  const inside = (root, p) => {
    const full = path.resolve(String(p)).toLowerCase()
    return full.startsWith(path.resolve(root).toLowerCase() + path.sep)
  }

  // bytes: Uint8Array (IPC) — on a phone the gateway decodes it from JSON first.
  async function save({ name, bytes }) {
    if (!(bytes instanceof Uint8Array)) return { ok: false, error: 'No file data.' }
    if (bytes.length > MAX_FILE_BYTES) return { ok: false, error: `Files can be up to ${MAX_FILE_BYTES / 1024 / 1024} MB.` }
    const month = new Date().toISOString().slice(0, 7)
    const dir = path.join(uploadsDir(), month)
    await fs.mkdir(dir, { recursive: true })
    const id = crypto.randomBytes(6).toString('hex')
    const clean = safeName(name)
    const file = path.join(dir, `${id}-${clean}`)
    await fs.writeFile(file, bytes)
    return { ok: true, file: { id, name: clean, path: file, size: bytes.length } }
  }

  // Finished files the AI made (files-plan.md, step 3): into the project's working folder if it has one, else
  // Files\output\<yyyy-mm>\. Never overwrites: a taken name gets " (2)".
  async function saveOutput({ name, bytes, projectId }) {
    if (!(bytes instanceof Uint8Array)) return { ok: false, error: 'No file data.' }
    if (bytes.length > MAX_FILE_BYTES) return { ok: false, error: 'The file is too big.' }
    const ws = projectId ? await getWorkspace(String(projectId)) : null
    const dir = ws || path.join(getDir(), 'output', new Date().toISOString().slice(0, 7))
    await fs.mkdir(dir, { recursive: true })
    const clean = await freeName(dir, safeName(name))
    const file = path.join(dir, clean)
    const change = ws ? await recordCreate(String(projectId), file).catch(() => null) : null
    await fs.writeFile(file, bytes, { flag: 'wx' })
    return { ok: true, inWorkspace: !!ws, change, file: { name: clean, path: file, size: bytes.length } }
  }

  // Deleting a chat deletes its copies: uploads and finished files in the Files folder (never the working folder).
  async function remove(paths) {
    let n = 0
    for (const p of Array.isArray(paths) ? paths : []) {
      if (!allDirs().some((d) => inside(path.join(d, 'uploads'), p) || inside(path.join(d, 'output'), p))) continue
      await fs.rm(String(p), { force: true }).catch(() => {})
      n++
    }
    return { ok: true, removed: n }
  }

  return { save, saveOutput, remove, inFiles: (p) => allDirs().some((d) => inside(d, p)), uploadsDir, inside }
}

module.exports = { createFiles, safeName, MAX_FILE_BYTES }
