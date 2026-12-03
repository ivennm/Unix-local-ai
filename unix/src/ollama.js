// Thin client for the local Ollama server.
// Desktop app: the private Ollama that main.cjs starts and stops with the app (electron/ollama-process.cjs).
// Browser dev (npm run dev): your normal Ollama on :11434, proxied at /ollama by Vite.
const api = typeof window !== 'undefined' ? window.unixAPI : undefined
const BASE = api ? api.ollamaUrl : '/ollama'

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

// Image & video generation (ComfyUI, electron/comfy.cjs). Desktop only.
export const getComfyInstalled = () => (api ? api.comfyInstalled() : Promise.resolve([]))
export const getComfyStatus = () => (api ? api.comfyStatus() : Promise.resolve({ state: 'stopped' }))
export const onComfyStatus = (cb) => (api ? api.onComfyStatus(cb) : () => {})
export const openComfyLog = () => api?.openComfyLog()
export const generateMedia = (req) => (api ? api.generateMedia(req) : Promise.resolve(desktopOnly))
export const stopMedia = () => api?.stopMedia()
export const freeMedia = () => (api ? api.freeMedia() : Promise.resolve())
export const mediaToGif = (p) => (api ? api.mediaToGif(p) : Promise.resolve(desktopOnly))
export const showMedia = (p) => api?.showMedia(p)
export const openMedia = (p) => api?.openMedia(p)
export const onMediaProgress = (cb) => (api ? api.onMediaProgress(cb) : () => {})
// Voice: speech to text / text to speech (electron/voice.cjs). Desktop only.
export const transcribe = (wav) => (api ? api.transcribe(wav) : Promise.resolve(desktopOnly))
export const speakText = (text, opts) => (api ? api.speak(text, opts) : Promise.resolve(desktopOnly))
export const stopVoice = () => api?.stopVoice()

// URL the page can load a generated file from (served by main.cjs, images folder only).
export const mediaUrl = (p) => `unix-media://file/?path=${encodeURIComponent(p)}`
export const openEngineLog = () => api?.openEngineLog()

// Hardware scan (electron/hardware.cjs). null in the browser, where every model is offered.
export const scanHardware = (force) => (api ? api.scanHardware(force) : Promise.resolve(null))

export async function listModels() {
  const r = await fetch(`${BASE}/api/tags`)
  if (!r.ok) throw new Error(`Ollama /api/tags: ${r.status}`)
  const { models } = await r.json()
  return models.map((m) => ({ name: m.name, size: m.size }))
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

// Stream a chat completion. onChunk receives {content, thinking} deltas.
export async function streamChat({ model, messages, num_ctx, signal, onChunk }) {
  const r = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    signal,
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      keep_alive: '15m',
      options: { num_ctx },
    }),
  })
  if (!r.ok) throw new Error(await errorText(r))

  const reader = r.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let stats = null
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
      if (j.done) stats = j
    }
  }
  return stats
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
