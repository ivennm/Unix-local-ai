// Microphone recording (for speech to text) and reading replies aloud (text to speech).
// The models run in the main process (electron/voice.cjs); this file handles audio in the page.
import { transcribe, speakText, stopVoice } from './ollama.js'

export const MAX_RECORD_SECONDS = 30 // Parakeet is most accurate on short clips
const RATE = 16000 // what Parakeet expects

// Kokoro v1.0 voices that read English well (id = speaker id in the model).
export const VOICES = [
  { id: 3, name: 'Heart (US, female)' },
  { id: 2, name: 'Bella (US, female)' },
  { id: 16, name: 'Michael (US, male)' },
  { id: 14, name: 'Fenrir (US, male)' },
  { id: 21, name: 'Emma (UK, female)' },
  { id: 26, name: 'George (UK, male)' },
]

// ---------- Recording ----------

/**
 * Starts recording from the default microphone. Returns { stop(): Promise<text>, cancel() }.
 * onLevel(0..1) gets the input level for a meter; onAutoStop() fires at MAX_RECORD_SECONDS.
 */
export async function startRecording({ onLevel = () => {}, onAutoStop = () => {} } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  // 16 kHz if the browser allows it; otherwise the device's rate, resampled before sending (iPhone Safari).
  let ctx
  try {
    ctx = new AudioContext({ sampleRate: RATE })
  } catch {
    ctx = new AudioContext()
  }
  await ctx.resume().catch(() => {})
  const source = ctx.createMediaStreamSource(stream)
  // ScriptProcessor is old but simple and fine for short dictation.
  const proc = ctx.createScriptProcessor(4096, 1, 1)
  const chunks = []
  proc.onaudioprocess = (e) => {
    const data = e.inputBuffer.getChannelData(0)
    chunks.push(new Float32Array(data))
    let peak = 0
    for (let i = 0; i < data.length; i += 32) peak = Math.max(peak, Math.abs(data[i]))
    onLevel(Math.min(1, peak * 2))
  }
  source.connect(proc)
  proc.connect(ctx.destination)
  const timer = setTimeout(onAutoStop, MAX_RECORD_SECONDS * 1000)

  const close = () => {
    clearTimeout(timer)
    proc.disconnect()
    source.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    ctx.close()
  }

  return {
    async stop() {
      close()
      const samples = join(chunks)
      if (samples.length < RATE * 0.3) return '' // under 0.3 s: nothing said
      const r = await transcribe(toWav(normalize(resample(samples, ctx.sampleRate, RATE)), RATE))
      if (!r.ok) throw new Error(r.error)
      return r.text
    },
    cancel: close,
  }
}

function join(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

// Linear resampling to the rate Parakeet expects; plenty for speech.
export function resample(s, from, to) {
  if (from === to) return s
  const out = new Float32Array(Math.floor((s.length * to) / from))
  const step = from / to
  for (let i = 0; i < out.length; i++) {
    const x = i * step
    const j = Math.floor(x)
    const f = x - j
    out[i] = s[j] * (1 - f) + (s[j + 1] ?? s[j]) * f
  }
  return out
}

// Quiet input hurts Parakeet (sherpa-onnx issue #4024): bring the peak up to ~0.9.
export function normalize(s) {
  let peak = 0
  for (const v of s) peak = Math.max(peak, Math.abs(v))
  if (peak < 0.01 || peak > 0.5) return s
  const g = 0.9 / peak
  return s.map((v) => v * g)
}

// 16-bit PCM mono WAV.
export function toWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + samples.length * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true)
  }
  return new Uint8Array(buf)
}

// ---------- Reading aloud ----------

// Split a reply into pieces so the first one can start playing while the rest is generated.
// Code blocks are kept inside a piece (the main process replaces them with "code omitted").
export function splitForSpeech(text, first = 220, rest = 900) {
  const sentences = String(text || '')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/\n/g, '\u0000'))
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((s) => s.replace(/\u0000/g, '\n').trim())
    .filter(Boolean)
  const parts = []
  let cur = ''
  for (const s of sentences) {
    const limit = parts.length === 0 ? first : rest
    if (cur && cur.length + s.length + 1 > limit) {
      parts.push(cur)
      cur = s
    } else cur = cur ? `${cur} ${s}` : s
  }
  if (cur) parts.push(cur)
  return parts
}

let session = 0
let audio = null
let speaking = false

// One audio player for every reply. iPhone Safari only lets a page play sound it started from a tap, and a
// reply is ready seconds after the tap, so the first tap anywhere unlocks this player for later use.
const player = typeof Audio !== 'undefined' ? new Audio() : null
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA='
if (player && typeof window !== 'undefined') {
  const unlock = () => {
    window.removeEventListener('touchend', unlock, true)
    window.removeEventListener('click', unlock, true)
    if (audio) return // already playing a reply
    player.src = SILENT_WAV
    player.play().catch(() => {})
  }
  window.addEventListener('touchend', unlock, true)
  window.addEventListener('click', unlock, true)
}

// Which reply is being read ({ key, state: 'idle' | 'loading' | 'playing' | 'error', error }), for the buttons.
let current = { key: null, state: 'idle', error: null }
const listeners = new Set()
const setCurrent = (c) => {
  current = c
  listeners.forEach((l) => l(c))
}
export function onSpeechState(cb) {
  listeners.add(cb)
  cb(current)
  return () => listeners.delete(cb)
}

/** Reads `text` aloud. `key` identifies the reply (for the buttons). Calling again stops the previous one. */
export async function speak(text, { key = null, sid = 3, speed = 1 } = {}) {
  const onState = (state, error = null) => setCurrent(state === 'done' ? { key: null, state: 'idle' } : { key, state, error })
  stopSpeaking()
  const my = ++session
  const parts = splitForSpeech(text)
  if (!parts.length) return
  speaking = true
  onState('loading')
  // Generate part i+1 while part i plays.
  let pending = speakText(parts[0], { sid, speed })
  for (let i = 0; i < parts.length; i++) {
    const r = await pending
    if (my !== session) return
    if (!r.ok) {
      speaking = false
      onState('error', r.error)
      return
    }
    pending = i + 1 < parts.length ? speakText(parts[i + 1], { sid, speed }) : null
    onState('playing')
    await play(r.audio)
    if (my !== session) return
  }
  speaking = false
  onState('done')
}

function play(bytes) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
    audio = player || new Audio()
    let done = false
    const end = () => {
      if (done) return
      done = true
      audio.onended = audio.onerror = audio.onpause = null
      URL.revokeObjectURL(url)
      resolve()
    }
    audio.onended = end
    audio.onerror = end
    audio.onpause = () => audio?.ended || end()
    audio.src = url
    audio.play().catch(end)
  })
}

export function stopSpeaking() {
  session++
  if (audio) {
    audio.pause()
    audio = null
  }
  // Only end voice processes when we were reading (a dictation may be transcribing).
  if (speaking) stopVoice()
  speaking = false
  if (current.state !== 'error') setCurrent({ key: null, state: 'idle', error: null })
}
