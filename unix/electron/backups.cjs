// Backup chats: every deleted chat is copied here first, with its attached files, so a chat deleted by accident
// can be brought back. The folder is "Backup chats" next to the chats folder (Documents\Unix\Chats\Backup chats
// by default). Backups are never deleted by Unix on its own; only from Settings → Backup chats.
//
// One folder per backup: "<yyyy-mm-dd hh-mm> <title> (<id>)\" holding chat.json (the chat plus deletedAt and
// backupOf) and files\ (copies of the uploads and finished files it used, named by their index).
const path = require('node:path')
const fs = require('node:fs/promises')
const { safeName } = require('./files.cjs')

// getChatsDir: the chats folder setting. inFilesFolder(path): whether a file is one of Unix's own copies (in
// Files\uploads or Files\output), the only attachments that are deleted with a chat and so need a backup.
function createBackups({ getChatsDir, inFilesFolder }) {
  const dir = () => path.join(getChatsDir(), 'Backup chats')
  const attachmentsOf = (chat) =>
    (chat?.messages || []).flatMap((m) => [...(m.files || []), ...(m.outputs || [])].map((f) => f?.path).filter(Boolean))

  // Copies the chat and its files. Returns the paths it copied (safe to delete now).
  async function save(chat) {
    if (!chat?.id) return []
    const now = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}`
    const title = safeName(String(chat.title || 'Chat').slice(0, 50)).replace(/\.+$/, '')
    let folder = path.join(dir(), `${stamp} ${title} (${chat.id})`)
    for (let k = 2; await exists(folder); k++) folder = path.join(dir(), `${stamp} ${title} (${chat.id}) ${k}`)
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
    const names = await fs.readdir(dir()).catch(() => [])
    const out = []
    for (const name of names) {
      const folder = path.join(dir(), name)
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
      const folder = backupFolder(id)
      if (!folder) continue
      await fs.rm(folder, { recursive: true, force: true })
      n++
    }
    return n
  }

  // Puts the chat back: its files to where they were (unless something is there now), the chat into the chats
  // folder (with a new id if one with its id exists again). The backup is removed once the chat is back.
  async function restore(id, chatsFolder) {
    const folder = backupFolder(id)
    const chat = folder && (await readChat(folder))
    if (!chat) throw new Error('That backup is gone.')
    for (const f of chat.backup?.files || []) {
      if (await exists(f.path)) continue
      await fs.mkdir(path.dirname(f.path), { recursive: true }).catch(() => {})
      await fs.copyFile(path.join(folder, 'files', path.basename(f.copy)), f.path).catch(() => {})
    }
    const { backup: _, ...back } = chat
    if (await exists(path.join(chatsFolder, `${back.id}.json`))) back.id = `${back.id}-r${Date.now().toString(36)}`
    back.updatedAt = Date.now()
    await fs.writeFile(path.join(chatsFolder, `${back.id}.json`), JSON.stringify(back, null, 2), 'utf8')
    await fs.rm(folder, { recursive: true, force: true })
    return back
  }

  // Only plain folder names inside the backup folder (nothing like "..\").
  function backupFolder(id) {
    const name = String(id || '')
    if (!name || name !== path.basename(name) || name === '.' || name === '..') return null
    return path.join(dir(), name)
  }

  return { dir, save, list, remove, restore, attachmentsOf }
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
