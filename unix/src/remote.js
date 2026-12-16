// The phone or Mac copy (Mobile mode): images, video and voice run on the PC through the gateway
// (electron/gateway.cjs). Same shape as the matching parts of window.unixAPI (electron/preload.cjs),
// so ollama.js can use either. null everywhere else.

// Bytes (recorded audio in, spoken audio out) travel inside JSON as { $bytes: base64 }.
function encode(v) {
  if (v instanceof Uint8Array) {
    let bin = ''
    for (let i = 0; i < v.length; i += 0x8000) bin += String.fromCharCode.apply(null, v.subarray(i, i + 0x8000))
    return { $bytes: btoa(bin) }
  }
  if (Array.isArray(v)) return v.map(encode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]))
  return v
}
function decode(v) {
  if (v && typeof v === 'object' && typeof v.$bytes === 'string') return Uint8Array.from(atob(v.$bytes), (c) => c.charCodeAt(0))
  if (Array.isArray(v)) return v.map(decode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]))
  return v
}

// Mobile mode turned off on the PC: Unix answers every request with 503 and X-Unix-Mobile: off. Reload, so the
// service worker (public/sw.js) shows the "Mobile mode is off" page instead of error messages in the chat.
if (typeof window !== 'undefined' && window.unixRemote) {
  const fetchPc = window.fetch.bind(window)
  let reloading = false
  window.fetch = async (...args) => {
    const r = await fetchPc(...args)
    if (r.status === 503 && r.headers.get('X-Unix-Mobile') === 'off' && !reloading) {
      reloading = true
      location.reload()
    }
    return r
  }
}

async function call(name, ...args) {
  let r
  try {
    r = await fetch(`/__unix/call/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: encode(args) }),
    })
  } catch {
    return { ok: false, error: 'Can’t reach the PC.' }
  }
  const body = String(r.headers.get('content-type')).includes('json') ? await r.json().catch(() => null) : null
  if (!body) return { ok: false, error: 'Unix on the PC needs a restart for this. Close it and open it again.' }
  if (!r.ok) return { ok: false, error: body.error || `The PC answered ${r.status}` }
  return decode(body.result)
}

// One event stream for all live updates; EventSource reconnects by itself if the connection drops.
const handlers = new Map() // channel → Set(cb)
let stream = null
function on(channel, cb) {
  if (!handlers.has(channel)) handlers.set(channel, new Set())
  handlers.get(channel).add(cb)
  if (!stream) {
    stream = new EventSource('/__unix/events')
    // The PC closes the stream when Mobile mode goes off: check why (the fetch above reloads if so).
    stream.onerror = () => fetch('./manifest.webmanifest', { cache: 'no-store' }).catch(() => {})
    stream.onmessage = (e) => {
      try {
        const { channel: ch, data } = JSON.parse(e.data)
        handlers.get(ch)?.forEach((h) => h(decode(data)))
      } catch {}
    }
  }
  return () => handlers.get(channel)?.delete(cb)
}

export const remote =
  typeof window !== 'undefined' && window.unixRemote
    ? {
        scanHardware: (force) => call('hardware:scan', !!force).then((r) => (r?.ok === false ? null : r)),
        comfyFound: () => call('comfy:found'),
        comfyInstalled: () => call('comfy:installed').then((r) => (Array.isArray(r) ? r : [])),
        comfyStatus: () => call('comfy:status'),
        onComfyStatus: (cb) => on('comfy:status', cb),
        generateMedia: (req) => call('media:generate', req),
        stopMedia: () => call('media:stop'),
        freeMedia: () => call('media:free'),
        mediaToGif: (p) => call('media:toGif', p),
        onMediaProgress: (cb) => on('media:progress', cb),
        listThemeGifs: (id) => call('themeGifs:list', id).then((r) => (r?.ok === false ? null : r)),
        transcribe: (wav) => call('voice:transcribe', wav),
        speak: (text, opts) => call('voice:speak', text, opts),
        stopVoice: () => call('voice:stop'),
        webSearch: (args) => call('web:search', args),
        webOpen: (url) => call('web:open', url),
        webStatus: () => call('web:status'),
        onWebStatus: (cb) => on('web:status', cb),
        saveFile: (req) => call('files:save', req),
        removeFiles: (paths) => call('files:remove', paths),
        saveOutput: (req) => call('files:saveOutput', req),
        makePdf: (req) => call('files:makePdf', req),
        // The folder itself is picked on the PC; everything else works from the phone too.
        workspace: (name, ...args) =>
          ['choose', 'create', 'clear', 'open'].includes(name)
            ? Promise.resolve({ ok: false, error: 'Choose the working folder on the PC.' })
            : call(`workspace:${name}`, ...args),
        onWorkspaceOutput: (cb) => on('workspace:output', cb),
        // Updating Unix on the PC from the phone (Settings → About).
        updateStatus: () => call('update:status'),
        checkForUpdates: () => call('update:check'),
        downloadUpdate: () => call('update:download'),
        installUpdate: () => call('update:install'),
        onUpdateStatus: (cb) => on('update:status', cb),
        openReleasesPage: () => call('update:releasesPage', false).then((url) => typeof url === 'string' && window.open(url, '_blank')),
      }
    : null
