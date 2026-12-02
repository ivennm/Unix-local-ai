// Chat/project persistence.
// Desktop app (Electron): JSON files in a folder the user picks (window.unixAPI, see electron/preload.cjs).
// Browser (npm run dev): falls back to localStorage so the UI still works.

const api = typeof window !== 'undefined' ? window.unixAPI : undefined
export const isDesktop = !!api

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

export const newId = () =>
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)

export async function loadChats() {
  if (api) return api.listChats()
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

export async function saveChat(chat) {
  if (api) return api.saveChat(chat)
  const all = LS.get('unix.chats', {})
  all[chat.id] = chat
  LS.set('unix.chats', all)
}

export async function deleteChat(id) {
  if (api) return api.deleteChat(id)
  const all = LS.get('unix.chats', {})
  delete all[id]
  LS.set('unix.chats', all)
}

export async function loadProjects() {
  if (api) return api.listProjects()
  return LS.get('unix.projects', [])
}

export async function saveProjects(projects) {
  if (api) return api.saveProjects(projects)
  LS.set('unix.projects', projects)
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
export const openFolder = (dir) => api?.openFolder(dir)

export function titleFrom(text) {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > 48 ? t.slice(0, 47) + '…' : t || 'New chat'
}
