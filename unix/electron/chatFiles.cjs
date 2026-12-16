// Where chats are kept on disk. A chat in a sidebar folder with a password is stored apart from the others, so it's
// clear from the outside which files are private:
//   <chats folder>\chats\<id>.json               chats without a password
//   <chats folder>\Locked chats\chats\<id>.json  chats in a password folder
// (backups.cjs keeps its backups the same way). The files aren't encrypted: this only separates them.
//
// Everything that writes goes through one queue, so a save, a move and a delete of the same chat can't overlap.
const path = require('node:path')
const fs = require('node:fs/promises')

const LOCKED_DIR = 'Locked chats'
const ID = /^[a-z0-9-]+$/i

function createChatFiles({ getDir, readJson, writeJson }) {
  const openDir = () => path.join(getDir(), 'chats')
  const lockedDir = () => path.join(getDir(), LOCKED_DIR, 'chats')
  const foldersFile = () => path.join(getDir(), 'folders.json')
  const folders = async () => {
    const f = await readJson(foldersFile(), [])
    return Array.isArray(f) ? f : []
  }
  const file = (dir, id) => {
    if (!ID.test(String(id))) throw new Error('Bad chat id')
    return path.join(dir, `${id}.json`)
  }
  const has = (p) => fs.access(p).then(() => true, () => false)

  let last = Promise.resolve()
  const queued = (fn) => (...args) => {
    const r = last.then(() => fn(...args))
    last = r.catch(() => {})
    return r
  }

  // true | false, or null when the chat's folder isn't in folders.json (deleted, or the file can't be read).
  function lockState(chat, list) {
    if (!chat?.folderId) return false
    const f = list.find((x) => x?.id === chat.folderId)
    return f ? !!f.password : null
  }

  async function idsIn(dir) {
    const names = await fs.readdir(dir).catch(() => [])
    return names.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((id) => ID.test(id))
  }
  const newer = (a, b) => (!b || (a && (a.updatedAt || 0) >= (b.updatedAt || 0)) ? a : b)
  const read = async (id) =>
    newer(await readJson(file(lockedDir(), id), null), await readJson(file(openDir(), id), null))

  async function list() {
    const ids = new Set([...(await idsIn(openDir())), ...(await idsIn(lockedDir()))])
    return (await Promise.all([...ids].map(read))).filter(Boolean)
  }

  async function save(chat) {
    const open = file(openDir(), chat?.id)
    const locked = file(lockedDir(), chat.id)
    const state = lockState(chat, await folders())
    const toLocked = state ?? (await has(locked)) // unknown folder: stay where it is
    const [to, from] = toLocked ? [locked, open] : [open, locked]
    await fs.mkdir(path.dirname(to), { recursive: true })
    await writeJson(to, chat)
    await fs.rm(from, { force: true }) // only once the new copy is written
  }

  // remove(id, before): before(chat, locked) makes the backup; if it fails, nothing is deleted.
  async function remove(id, before) {
    const locked = file(lockedDir(), id)
    const open = file(openDir(), id)
    const chat = await read(id)
    if (chat) await before?.(chat, (await has(locked)) || lockState(chat, await folders()) === true)
    await fs.rm(open, { force: true })
    await fs.rm(locked, { force: true })
  }

  // Put every chat where it belongs (at start, and when a folder gets or loses its password).
  async function sort() {
    const list = await folders()
    for (const id of new Set([...(await idsIn(openDir())), ...(await idsIn(lockedDir()))])) {
      try {
        const open = file(openDir(), id)
        const locked = file(lockedDir(), id)
        const [inOpen, inLocked] = [await has(open), await has(locked)]
        const a = inOpen ? await readJson(open, null) : null
        const b = inLocked ? await readJson(locked, null) : null
        const chat = newer(b, a)
        if (!chat) continue // unreadable: leave it alone
        const toLocked = lockState(chat, list) ?? inLocked
        const [to, from] = toLocked ? [locked, open] : [open, locked]
        const source = chat === b ? locked : open
        if (source !== to) {
          await fs.mkdir(path.dirname(to), { recursive: true })
          await fs.rename(source, to)
        } else if (inOpen && inLocked) await fs.rm(from, { force: true }) // an older copy
      } catch {} // e.g. the file is open in another program: tried again at the next start
    }
  }

  async function saveFolders(next) {
    await writeJson(foldersFile(), Array.isArray(next) ? next : [])
    await sort()
  }

  return {
    list: queued(list),
    get: queued(read),
    save: queued(save),
    remove: queued(remove),
    sort: queued(sort),
    listFolders: folders,
    saveFolders: queued(saveFolders),
    exists: async (id) => (await has(file(openDir(), id))) || (await has(file(lockedDir(), id))),
    lockState: async (chat) => lockState(chat, await folders()),
  }
}

module.exports = { createChatFiles, LOCKED_DIR }
