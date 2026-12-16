// Chat/project persistence.
// Desktop app (Electron): JSON files in a folder the user picks (window.unixAPI, see electron/preload.cjs).
// Phone or Mac through Mobile mode: the same files on the PC, through the gateway (electron/gateway.cjs).
// Browser (npm run dev): falls back to localStorage so the UI still works.

import { remote } from './remote.js'

const api = typeof window !== 'undefined' ? window.unixAPI : undefined
export const isDesktop = !!api
// The copy a phone or Mac opens through Mobile mode (electron/gateway.cjs sets this). PC-only controls hide there.
export const isRemote = typeof window !== 'undefined' && !!window.unixRemote

// This page, for as long as it's open: tells the PC who saved a chat and who is waiting in line (src/gpuQueue.js).
export const CLIENT = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

const LS = {
  get(k, d) {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d
    } catch {
      return d
    }
  },
  set(k, v) {
    localStorage.setItem(k, JSON.stringify(v))
  },
}

// Chat storage on the PC, for the remote copy.
async function pc(method, route, body) {
  const r = await fetch(`/__unix${route}`, {
    method,
    headers: { 'X-Unix-Client': CLIENT, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `The PC answered ${r.status}`)
  if (r.status === 204) return null
  // An older Unix on the PC answers with the web page instead of chats.
  if (!String(r.headers.get('content-type')).includes('json')) throw new Error('Unix on the PC needs a restart to share chats. Close it and open it again.')
  return r.json()
}

// Chats made on this phone before chats were stored on the PC: copy them over once, then forget the local copy.
async function moveLocalChatsToPc() {
  const local = LS.get('unix.chats', null)
  if (local) {
    for (const chat of Object.values(local)) await pc('PUT', `/chats/${chat.id}`, chat)
    localStorage.removeItem('unix.chats')
  }
  const localProjects = LS.get('unix.projects', null)
  if (localProjects?.length) {
    const onPc = await pc('GET', '/projects')
    const have = new Set(onPc.map((p) => p.id))
    await pc('PUT', '/projects', [...onPc, ...localProjects.filter((p) => !have.has(p.id))])
  }
  localStorage.removeItem('unix.projects')
}

export const newId = () =>
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)

export async function loadChats() {
  if (api) return api.listChats()
  if (isRemote) {
    await moveLocalChatsToPc().catch(() => {})
    return pc('GET', '/chats')
  }
  const chats = LS.get('unix.chats', null)
  if (chats) return Object.values(chats)
  // One-time migration of the single chat the first version kept.
  const old = LS.get('unix.messages', [])
  if (!old.length) return []
  const now = Date.now()
  const chat = {
    id: newId(),
    title: titleFrom(old.find((m) => m.role === 'user')?.content || 'Earlier chat'),
    projectId: null,
    createdAt: now,
    updatedAt: now,
    messages: old,
  }
  LS.set('unix.chats', { [chat.id]: chat })
  localStorage.removeItem('unix.messages')
  return [chat]
}

// One chat as it is on the PC now, or null if it's gone.
export async function loadChat(id) {
  if (api) return api.getChat(id)
  if (isRemote) return pc('GET', `/chats/${id}`)
  return LS.get('unix.chats', {})[id] || null
}

// cb({ kind: 'chat' | 'projects' | 'folders', id? }): another device changed something.
export const onChatsChanged = (cb) => {
  const from = api || remote
  return from?.onChatsChanged ? from.onChatsChanged((c) => c?.by !== CLIENT && cb(c)) : () => {}
}

export async function saveChat(chat) {
  if (api) return api.saveChat(chat)
  if (isRemote) return pc('PUT', `/chats/${chat.id}`, chat)
  const all = LS.get('unix.chats', {})
  all[chat.id] = chat
  LS.set('unix.chats', all)
}

export async function deleteChat(id) {
  if (api) return api.deleteChat(id)
  if (isRemote) return pc('DELETE', `/chats/${id}`)
  const all = LS.get('unix.chats', {})
  delete all[id]
  LS.set('unix.chats', all)
}

export async function loadProjects() {
  if (api) return api.listProjects()
  if (isRemote) return pc('GET', '/projects')
  return LS.get('unix.projects', [])
}

export async function saveProjects(projects) {
  if (api) return api.saveProjects(projects)
  if (isRemote) return pc('PUT', '/projects', projects)
  LS.set('unix.projects', projects)
}

// Sidebar folders: [{ id, name, createdAt, password?: { salt, hash } }]. Chats point to one with folderId.
export async function loadFolders() {
  if (api) return (await api.listFolders?.()) || []
  if (isRemote) return pc('GET', '/folders').catch(() => [])
  return LS.get('unix.folders', [])
}

export async function saveFolders(folders) {
  if (api) return api.saveFolders?.(folders)
  if (isRemote) return pc('PUT', '/folders', folders)
  LS.set('unix.folders', folders)
}

// { chatsDir, imagesDir } on desktop; nulls in the browser.
export async function getSettings() {
  if (api) return api.getSettings()
  return { chatsDir: null, imagesDir: null }
}

export const pickFolder = (title) => api?.pickFolder(title)
// Copies existing chats/projects into the new folder (never deletes the old copy), then switches.
export const setChatsDir = (dir) => api?.setChatsDir(dir)
export const setImagesDir = (dir) => api?.setImagesDir(dir)
// Attachments from now on; earlier ones stay where they were and keep working.
export const setFilesDir = (dir) => api?.setFilesDir(dir)
export const openFolder = (dir) => api?.openFolder(dir)
// Backup chats (electron/backups.cjs): deleted chats, kept until deleted in Settings. PC only.
export const listBackups = () => (api?.listBackups ? api.listBackups() : Promise.resolve(null))
export const deleteBackups = (ids) => api?.deleteBackups(ids)
export const restoreBackup = (id) => api?.restoreBackup(id)

export function titleFrom(text) {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > 48 ? t.slice(0, 47) + '…' : t || 'New chat'
}
