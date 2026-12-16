// Backup chats: every deleted chat is copied here first, with its attached files, so a chat deleted by accident
// can be brought back. The folder is "Backup chats" next to the chats folder (Documents\Unix\Chats\Backup chats
// by default). Backups are never deleted by Unix on its own; only from Settings → Backup chats.
//
// Backups of chats from a password folder go to "Locked chats\Backup chats" instead (see chatFiles.cjs).
//
// One folder per backup: "<yyyy-mm-dd hh-mm> <title> (<id>)\" holding chat.json (the chat plus deletedAt and
// backupOf) and files\ (copies of the uploads and finished files it used, named by their index).
const path = require('node:path')
const fs = require('node:fs/promises')
const { safeName } = require('./files.cjs')
const { LOCKED_DIR } = require('./chatFiles.cjs')

// getChatsDir: the chats folder setting. inFilesFolder(path): whether a file is one of Unix's own copies (in
// Files\uploads or Files\output), the only attachments that are deleted with a chat and so need a backup.
function createBackups({ getChatsDir, inFilesFolder }) {
  const dir = () => path.join(getChatsDir(), 'Backup chats')
  const lockedDir = () => path.join(getChatsDir(), LOCKED_DIR, 'Backup chats')
  const attachmentsOf = (chat) =>
    (chat?.messages || []).flatMap((m) => [...(m.files || []), ...(m.outputs || [])].map((f) => f?.path).filter(Boolean))

  // Copies the chat and its files. Returns the paths it copied (safe to delete now).
  async function save(chat, locked = false) {
    if (!chat?.id) return []
    const now = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}`
    const title = safeName(String(chat.title || 'Chat').slice(0, 50)).replace(/\.+$/, '')
    const base = `${stamp} ${title} (${chat.id})`
    let name = base
    for (let k = 2; (await exists(path.join(dir(), name))) || (await exists(path.join(lockedDir(), name))); k++) name = `${base} ${k}`
    const folder = path.join(locked ? lockedDir() : dir(), name)
    await fs.mkdir(path.join(folder, 'files'), { recursive: true })
    const files = []
    for (const [i, p] of [...new Set(attachmentsOf(chat))].entries()) {
      if (!inFilesFolder(p)) continue
      const copy = path.join(folder, 'files', `${i}-${path.basename(p)}`)
      if (await fs.copyFile(p, copy).then(() => true, () => false)) files.push({ path: p, copy: path.basename(copy) })
    }
    await fs.writeFile(
      path.join(folder, 'chat.json'),
      JSON.stringify({ ...chat, backup: { deletedAt: now.getTime(), files } }, null, 2),
      'utf8'
    )
    return files.map((f) => f.path)
  }

  // → [{ id (folder name), chatId, title, deletedAt, messages, files, bytes }], newest first.
  async function list() {
    const out = []
    for (const folder of await allFolders()) {
      const name = path.basename(folder)
      const chat = await readChat(folder)
      if (!chat) continue
      out.push({
        id: name,
        chatId: chat.id,
        title: chat.title || 'Chat',
        deletedAt: chat.backup?.deletedAt || (await fs.stat(folder)).mtimeMs,
        messages: chat.messages?.length || 0,
        files: chat.backup?.files?.length || 0,
        bytes: await size(folder),
      })
    }
    return out.sort((a, b) => b.deletedAt - a.deletedAt)
  }

  // ids: backup folder names. Returns how many were deleted.
  async function remove(ids) {
    let n = 0
    for (const id of Array.isArray(ids) ? ids : []) {
      const folder = await backupFolder(id)
      if (!folder) continue
      await fs.rm(folder, { recursive: true, force: true })
      n++
    }
    return n
  }

  // Puts the chat back: its files to where they were (unless something is there now), the chat into the chats
  // folder (with a new id if one with its id exists again). The backup is removed once the chat is back.
  // chats: the chat store (chatFiles.cjs), which puts a chat from a password folder with the locked ones.
  async function restore(id, chats) {
    const folder = await backupFolder(id)
    const chat = folder && (await readChat(folder))
    if (!chat) throw new Error('That backup is gone.')
    for (const f of chat.backup?.files || []) {
      if (await exists(f.path)) continue
      await fs.mkdir(path.dirname(f.path), { recursive: true }).catch(() => {})
      await fs.copyFile(path.join(folder, 'files', path.basename(f.copy)), f.path).catch(() => {})
    }
    const { backup: _, ...back } = chat
    if (await chats.exists(back.id)) back.id = `${back.id}-r${Date.now().toString(36)}`
    back.updatedAt = Date.now()
    await chats.save(back)
    await fs.rm(folder, { recursive: true, force: true })
    return back
  }

  // Only plain folder names inside the backup folder (nothing like "..\").
  async function backupFolder(id) {
    const name = String(id || '')
    if (!name || name !== path.basename(name) || name === '.' || name === '..') return null
    const locked = path.join(lockedDir(), name)
    return (await exists(locked)) ? locked : path.join(dir(), name)
  }

  async function allFolders() {
    const out = []
    for (const d of [dir(), lockedDir()]) for (const n of await fs.readdir(d).catch(() => [])) out.push(path.join(d, n))
    return out
  }

  // Move each backup to the side it belongs on. lockState(chat): true | false | null when its folder is gone; nobody
  // can tell any more whether that one had a password, so its backup counts as private.
  async function sort(lockState) {
    for (const folder of await allFolders()) {
      const chat = await readChat(folder)
      if (!chat) continue
      const to = path.join((await lockState(chat)) === false ? dir() : lockedDir(), path.basename(folder))
      if (to === folder || (await exists(to))) continue
      await fs.mkdir(path.dirname(to), { recursive: true })
      await fs.rename(folder, to).catch(() => {}) // in use: tried again at the next start
    }
  }

  return { dir, save, list, remove, restore, sort, attachmentsOf }
}

async function readChat(folder) {
  try {
    return JSON.parse(await fs.readFile(path.join(folder, 'chat.json'), 'utf8'))
  } catch {
    return null
  }
}

const exists = (p) => fs.access(p).then(() => true, () => false)

async function size(p) {
  const st = await fs.stat(p).catch(() => null)
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  let n = 0
  for (const e of await fs.readdir(p).catch(() => [])) n += await size(path.join(p, e))
  return n
}

module.exports = { createBackups }
