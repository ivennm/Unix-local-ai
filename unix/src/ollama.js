// Thin client for the local Ollama server.
// Desktop app: the private Ollama that main.cjs starts and stops with the app (electron/ollama-process.cjs).
// Browser dev (npm run dev): your normal Ollama on :11434, proxied at /ollama by Vite.
import { remote } from './remote.js'

const api = typeof window !== 'undefined' ? window.unixAPI : undefined
const BASE = api ? api.ollamaUrl : '/ollama'
// Images, video, voice and the hardware scan: the desktop app's IPC, or on a phone/Mac in Mobile mode the PC
// through the gateway (src/remote.js). Downloads, folders and settings stay desktop-only (api).
const pc = api || remote

// Engine = the Ollama process. In the browser there is no managed engine, so report it as ready.
export const getEngineStatus = () => (api ? api.getEngineStatus() : Promise.resolve({ state: 'ready' }))
export const onEngineStatus = (cb) => (api ? api.onEngineStatus(cb) : () => {})
export const restartEngine = () => api?.restartEngine()

// Model downloads run in the main process (electron/models.cjs). Browser: none.
export const getPullStatus = () => (api ? api.pullStatus() : Promise.resolve({ jobs: {}, pending: [] }))
export const onPullProgress = (cb) => (api ? api.onPullProgress(cb) : () => {})
export const startPull = (models) => api?.pullModels(models)
export const cancelPull = (model) => api?.cancelPull(model)
export const forgetPull = (model) => api?.forgetPull(model)

// Settings → Models (desktop only).
const desktopOnly = { ok: false, error: 'Only available in the desktop app.' }
export const modelsInfo = () => (api ? api.modelsInfo() : Promise.resolve(null))
export const deleteModel = (model) => (api ? api.deleteModel(model) : Promise.resolve(desktopOnly))
export const moveModels = (dir, copy) => (api ? api.moveModels(dir, copy) : Promise.resolve(desktopOnly))
export const deleteModelsFolder = (dir) => (api ? api.deleteModelsFolder(dir) : Promise.resolve(desktopOnly))
export const onMoveProgress = (cb) => (api ? api.onMoveProgress(cb) : () => {})
export const updateSettings = (patch) => (api ? api.updateSettings(patch) : Promise.resolve(null))

// Image & video generation (ComfyUI, electron/comfy.cjs). Desktop app, or the PC from a phone.
// Image/video models the user put in the models folder: { models (like catalog entries), unknown: [{ name, sizeGb, reason }] }.
export const getComfyFound = () =>
  (pc?.comfyFound ? pc.comfyFound().catch(() => null) : Promise.resolve(null)).then((r) => ({ models: r?.models || [], unknown: r?.unknown || [] }))
export const getComfyInstalled = () => (pc ? pc.comfyInstalled() : Promise.resolve([]))
export const getComfyStatus = () => (pc ? pc.comfyStatus() : Promise.resolve({ state: 'stopped' }))
export const onComfyStatus = (cb) => (pc ? pc.onComfyStatus(cb) : () => {})
export const openComfyLog = () => api?.openComfyLog()
export const generateMedia = (req) => (pc ? pc.generateMedia(req) : Promise.resolve(desktopOnly))
export const stopMedia = () => pc?.stopMedia()
export const freeMedia = () => (pc ? pc.freeMedia() : Promise.resolve())
export const mediaToGif = (p) => (pc ? pc.mediaToGif(p) : Promise.resolve(desktopOnly))
// On a phone there's no folder to show; "Open" opens the file in a new tab.
export const canShowMedia = !!api
export const showMedia = (p) => api?.showMedia(p)
export const openMedia = (p) => (api ? api.openMedia(p) : remote && window.open(mediaUrl(p), '_blank'))
// Phone or Mac: save a generated file onto the device. Images and GIFs open the share sheet (Save Image puts
// them in Photos). Videos, and browsers without file sharing, download the file instead (iPhone: Files app).
export const canSaveMedia = !!(api || remote)
const MEDIA_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm' }
export async function saveMedia(p) {
  if (api) return api.saveFileAs(p) // PC: Save a copy
  const name = String(p).split(/[\\/]/).pop()
  const type = MEDIA_TYPES[name.split('.').pop().toLowerCase()] || 'application/octet-stream'
  if (type.startsWith('image/') && navigator.canShare) {
    try {
      const blob = await (await fetch(mediaUrl(p))).blob()
      const file = new File([blob], name, { type })
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] })
        return
      }
    } catch (e) {
      if (e?.name === 'AbortError') return // closed the share sheet
    }
  }
  const a = document.createElement('a')
  a.href = `${mediaUrl(p)}&download=1`
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
}
export const onMediaProgress = (cb) => (pc ? pc.onMediaProgress(cb) : () => {})
// Voice: speech to text / text to speech (electron/voice.cjs). Desktop app, or the PC from a phone.
export const transcribe = (wav) => (pc ? pc.transcribe(wav) : Promise.resolve(desktopOnly))
export const speakText = (text, opts) => (pc ? pc.speak(text, opts) : Promise.resolve(desktopOnly))
export const stopVoice = () => pc?.stopVoice()

// Attachments (electron/files.cjs): stored on the PC, from the PC window or a phone.
export const saveFile = (name, bytes) => (pc ? pc.saveFile({ name, bytes }) : Promise.resolve(desktopOnly))
export const removeFiles = (paths) => (pc && paths?.length ? pc.removeFiles(paths) : Promise.resolve())
export const canShowFile = !!api
export const showFile = (p) => api?.showFile(p)
export const openFile = (p) => (api ? api.openFile(p) : remote && window.open(mediaUrl(p), '_blank'))

// Finished files (src/makeFiles.js): stored on the PC, in Files\output or the project's working folder.
export const saveOutput = (name, bytes, projectId = null) =>
  pc ? pc.saveOutput({ name, bytes, projectId }) : Promise.resolve(desktopOnly)
export const makePdf = (name, html, projectId = null) =>
  pc ? pc.makePdf({ name, html, projectId }) : Promise.resolve(desktopOnly)
// Download any Unix file: on the PC "Save a copy" (pick where), on a phone or Mac the browser's download.
// name: the name to save it under (attachments are stored as <id>-<name>).
export async function downloadFile(p, name) {
  const fileName = name || String(p).split(/[\\/]/).pop()
  if (api) return api.saveFileAs(p, fileName)
  const a = document.createElement('a')
  a.href = `${mediaUrl(p)}&download=1&name=${encodeURIComponent(fileName)}`
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  return { ok: true }
}

// Working folders (electron/workspace.cjs). name: get | list | read | write | edit | mkdir | delete | undo | run | stop
// (PC and phone) and choose | create | clear | open (PC only).
export const workspace = (name, ...args) => (pc ? pc.workspace(name, ...args) : Promise.resolve(desktopOnly))
export const onWorkspaceOutput = (cb) => (pc ? pc.onWorkspaceOutput(cb) : () => {})

// URL the page can load a generated file or an attachment from: served by main.cjs in the desktop app,
// by the gateway on a phone.
export const mediaUrl = (p) =>
  remote ? `/__unix/media?path=${encodeURIComponent(p)}` : `unix-media://file/?path=${encodeURIComponent(p)}`
export const openEngineLog = () => api?.openEngineLog()

// The line for the graphics card on the PC (electron/gpuQueue.cjs; src/gpuQueue.js uses these).
export const hasQueue = !!pc?.queue
export const queueCall = (name, req, opts) => pc.queue(name, req, opts)
export const onQueueUpdate = (cb) => pc.onQueue(cb)

// Mobile mode gateway (electron/gateway.cjs): { state: off|starting|on|error, url, qr, devices, error, link }.
export const getMobileStatus = () => (api ? api.mobileStatus() : Promise.resolve({ state: 'off' }))
export const onMobileStatus = (cb) => (api ? api.onMobileStatus(cb) : () => {})
export const retryMobile = () => api?.retryMobile()

// Hardware scan (electron/hardware.cjs). null in the browser, where every model is offered.
export const scanHardware = (force) => (pc ? pc.scanHardware(force) : Promise.resolve(null))

export async function listModels() {
  const r = await fetch(`${BASE}/api/tags`)
  if (!r.ok) throw new Error(`Ollama /api/tags: ${r.status}`)
  const { models } = await r.json()
  return models.map((m) => ({ name: m.name, size: m.size }))
}

// Whether a model can see images (Ollama's "vision" capability). A model without it drops images without a word,
// so pages that need looking at are described instead. Unknown (Ollama unreachable): assume it can.
const seeing = new Map()
export function modelCanSee(model) {
  if (!seeing.has(model)) {
    seeing.set(
      model,
      fetch(`${BASE}/api/show`, { method: 'POST', body: JSON.stringify({ model }) })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (Array.isArray(j?.capabilities) ? j.capabilities.includes('vision') : true))
        .catch(() => {
          seeing.delete(model)
          return true
        })
    )
  }
  return seeing.get(model)
}

// Which models are loaded right now, and how much of each sits in VRAM.
export async function listLoaded() {
  const r = await fetch(`${BASE}/api/ps`)
  if (!r.ok) return []
  const { models } = await r.json()
  return models || []
}

// Free VRAM held by a model (plan: "keep_alive": 0).
export async function unloadModel(model) {
  await fetch(`${BASE}/api/generate`, {
    method: 'POST',
    body: JSON.stringify({ model, keep_alive: 0 }),
  }).catch(() => {})
}

// Load a model into VRAM ahead of the first message.
export async function preloadModel(model, num_ctx) {
  const r = await fetch(`${BASE}/api/generate`, {
    method: 'POST',
    body: JSON.stringify({ model, keep_alive: '15m', options: { num_ctx } }),
  })
  if (!r.ok) throw new Error(await errorText(r))
}

// Web search (electron/searxng.cjs + electron/search.cjs). Desktop app, or the PC from a phone. Never throw.
const webOff = { ok: false, error: 'Web search runs on the PC, in the desktop app.' }
export const webSearch = (args) => (pc?.webSearch ? pc.webSearch(args) : Promise.resolve(webOff))
export const webOpen = (url) => (pc?.webOpen ? pc.webOpen(url) : Promise.resolve(webOff))
export const getWebStatus = () => (pc?.webStatus ? pc.webStatus() : Promise.resolve(null))
export const onWebStatus = (cb) => (pc?.onWebStatus ? pc.onWebStatus(cb) : () => {})
// Settings → Internet (PC only).
export const webInstall = () => (api ? api.webInstall() : Promise.resolve(desktopOnly))
export const webSetEnabled = (on) => (api ? api.webSetEnabled(on) : Promise.resolve(desktopOnly))
export const webSetEngines = (off) => api?.webSetEngines(off)
export const webRestart = () => api?.webRestart()
export const webOpenLog = () => api?.webOpenLog()
export const webRemove = () => (api ? api.webRemove() : Promise.resolve(desktopOnly))

// Some chat templates (Qwen's) refuse a system message anywhere but first: "System message must be at the
// beginning". System messages at the start are joined into one; a later one (web results, "stop using tools now",
// a retry note) becomes a note from the app inside the user message next to it, or its own user message.
export function placeSystemMessages(messages) {
  const out = []
  let lead = true
  for (const m of messages) {
    if (m.role !== 'system') {
      lead = false
      out.push({ ...m })
      continue
    }
    const text = String(m.content || '')
    if (lead) {
      if (out.length) out[0].content += `\n\n${text}`
      else out.push({ role: 'system', content: text })
      continue
    }
    const prev = out[out.length - 1]
    if (prev?.role === 'user') prev.content = `${prev.content}\n\n[Note from the app: ${text}]`
    else out.push({ role: 'user', content: `[Note from the app: ${text}]`, fromApp: true })
  }
  // A note followed by the user's own message: put the note in front of it instead (web results before a question).
  for (let i = out.length - 2; i >= 0; i--) {
    if (out[i].fromApp && out[i + 1].role === 'user') {
      out[i + 1].content = `${out[i].content}\n\n${out[i + 1].content}`
      out.splice(i, 1)
    }
  }
  return out.map(({ fromApp, ...m }) => m)
}

// Stream a chat completion. onChunk receives {content, thinking} deltas.
// tools: Ollama tool definitions (optional). The returned stats carry the model's toolCalls ([] if none).
export async function streamChat({ model, messages, num_ctx, signal, onChunk, tools }) {
  const r = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    signal,
    body: JSON.stringify({
      model,
      messages: placeSystemMessages(messages),
      stream: true,
      keep_alive: '15m',
      options: { num_ctx },
      ...(tools?.length ? { tools } : {}),
    }),
  })
  if (!r.ok) throw new Error(await errorText(r))

  const reader = r.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let stats = null
  const toolCalls = []
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      const j = JSON.parse(line)
      if (j.error) throw new Error(j.error)
      if (j.message) onChunk({ content: j.message.content || '', thinking: j.message.thinking || '' })
      if (j.message?.tool_calls) toolCalls.push(...j.message.tool_calls)
      if (j.done) stats = j
    }
  }
  return { ...stats, toolCalls }
}

// Reaction GIFs (src/themeGifs.js): when a message touches several topics, ask the loaded model which
// GIF fits. Short and non-streamed; same num_ctx as the chat so Ollama doesn't reload the model.
// Returns one of `options` or 'none'; null if the model gave nothing usable.
export async function askReactionGif({ model, num_ctx, userText, replyText, options }) {
  const prompt =
    `A chat app adds a small reaction GIF under the assistant's reply.\n` +
    `User said: """${String(userText).slice(0, 800)}"""\n` +
    `Assistant replied: """${String(replyText).slice(0, 600)}"""\n` +
    `GIF options: ${options.join(', ')}, none\n` +
    `Which option best fits the user's mood or main topic? Answer "none" if no GIF fits. ` +
    `Reply with exactly one option from the list and nothing else.`
  const body = (think) =>
    JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      stream: false,
      keep_alive: '15m',
      ...(think === false ? { think: false } : {}),
      options: { num_ctx, temperature: 0, num_predict: 24 },
    })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  try {
    // think:false keeps thinking models short; models without thinking may refuse the field, so retry without it.
    let r = await fetch(`${BASE}/api/chat`, { method: 'POST', body: body(false), signal: controller.signal })
    if (!r.ok) r = await fetch(`${BASE}/api/chat`, { method: 'POST', body: body(), signal: controller.signal })
    if (!r.ok) return null
    const answer = String((await r.json())?.message?.content || '')
      .toLowerCase()
      .replace(/<think>[\s\S]*?<\/think>/g, '')
    if (/\bnone\b/.test(answer)) return 'none'
    // Longest option first, so "sad-shocked" wins over "sad".
    return [...options].sort((a, b) => b.length - a.length).find((o) => answer.includes(o.toLowerCase())) || null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function errorText(r) {
  try {
    const j = await r.json()
    return j.error || `HTTP ${r.status}`
  } catch {
    return `HTTP ${r.status}`
  }
}
