// Mobile mode gateway: serves Unix to the owner's phone or Mac over Tailscale.
//
//   phone ──https──▶ tailscale serve (https://<pc>.<tailnet>.ts.net) ──▶ this gateway on 127.0.0.1:PORT
//                                                                          ├─ /ollama/api/…  → the private Ollama (a few chat endpoints only)
//                                                                          ├─ /__unix/…      → chats and projects in the PC's chats folder,
//                                                                          │                   image/video/voice calls, live events, generated files
//                                                                          └─ everything else → the built interface (dist/)
//
// Who gets in: `tailscale serve` adds a Tailscale-User-Login header naming the Tailscale user who sent each
// request. Only the user this PC is signed in as is let in; tagged devices and machines shared from other
// tailnets are turned away. The gateway only listens on 127.0.0.1, so nothing outside this PC reaches it
// except through Tailscale.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { execFile, execFileSync } = require('node:child_process')
const QRCode = require('qrcode')

const PORT = Number(process.env.UNIX_GATEWAY_PORT) || 11480 // the variable is only for testing next to a running Unix
const TARGET = `http://127.0.0.1:${PORT}`
const DIST = path.join(__dirname, '..', 'dist')
const SERVE_TIMEOUT_MS = 20000
const DEVICE_IDLE_MS = 2 * 60 * 1000 // a device counts as "using the PC" until it's been quiet this long

// The only Ollama calls a phone can make: chat, listing models and loading/unloading them.
// Downloading, deleting or copying models stays on the PC.
const OLLAMA_ROUTES = new Set(['GET /api/tags', 'GET /api/ps', 'GET /api/version', 'POST /api/chat', 'POST /api/generate', 'POST /api/show'])
const MAX_BODY_BYTES = 50 * 1024 * 1024

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

function tailscaleBinary() {
  const candidates =
    process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe')]
      : ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale']
  return candidates.find((p) => fs.existsSync(p)) || 'tailscale'
}

function ts(args, timeout = 10000) {
  return new Promise((resolve) => {
    execFile(tailscaleBinary(), args, { windowsHide: true, timeout }, (err, stdout, stderr) =>
      resolve({ ok: !err, missing: err?.code === 'ENOENT', out: String(stdout || ''), err: String(stderr || '') })
    )
  })
}

const problem = (error, link) => {
  const e = new Error(error)
  e.link = link
  return e
}

// This PC's Tailscale identity: its HTTPS name, the signed-in user, and the other devices (for naming who's connected).
async function tailscaleInfo() {
  const r = await ts(['status', '--json'])
  if (r.missing) throw Object.assign(problem('Tailscale isn’t installed on this PC. Install it, sign in, then try again.', 'https://tailscale.com/download'), { missing: true })
  let s
  try {
    s = JSON.parse(r.out)
  } catch {
    throw problem('Tailscale isn’t running on this PC. Open Tailscale, then try again.')
  }
  if (s.BackendState === 'NeedsLogin') throw problem('Tailscale isn’t signed in on this PC. Sign in to Tailscale, then try again.')
  if (s.BackendState !== 'Running') throw problem('Tailscale isn’t connected on this PC. Connect Tailscale, then try again.')
  const host = (s.CertDomains || [])[0]
  if (!host)
    throw problem(
      'HTTPS Certificates are off in your tailnet. Turn on MagicDNS and HTTPS Certificates in the Tailscale admin console under DNS, then try again.',
      'https://login.tailscale.com/admin/dns'
    )
  const owner = s.User?.[String(s.Self?.UserID)]?.LoginName
  if (!owner) throw problem('Couldn’t tell which Tailscale user this PC is signed in as.')
  const devices = new Map()
  for (const p of [s.Self, ...Object.values(s.Peer || {})]) {
    for (const ip of p?.TailscaleIPs || []) devices.set(ip, { name: p.HostName, os: p.OS })
  }
  return { host, owner: owner.toLowerCase(), devices }
}

// What `tailscale serve` currently sends to https://<host>:443, or null.
async function currentServeTarget(host) {
  const r = await ts(['serve', 'status', '--json'])
  if (!r.ok) return null
  try {
    const cfg = JSON.parse(r.out || '{}')
    return cfg.Web?.[`${host}:443`]?.Handlers?.['/']?.Proxy || (cfg.TCP?.['443'] ? 'another service' : null)
  } catch {
    return null
  }
}

// From main.cjs:
//   store(): { listChats, saveChat, deleteChat, listProjects, saveProjects }
//   calls: { 'media:generate': fn, 'voice:speak': fn, … } (the same functions the PC window uses over IPC)
//   mediaAllowed(path): whether a file is a generated image/video the phone may load
//   version: this Unix's version, reported by /__unix/hello
//   onStoreChange({ kind: 'chat' | 'projects' | 'folders', id? }, client): a phone saved something
function createGateway({ ollamaUrl, onStatus, store, calls = {}, mediaAllowed = () => false, version = '', onStoreChange = () => {} }) {
  const listeners = new Set() // open /__unix/events streams
  let status = { state: 'off' }
  let server = null
  let info = null // tailscaleInfo() while on
  const devices = new Map() // name → { os, lastSeen }: which devices are using the PC
  let retryTimer = null
  let deviceTimer = null
  let job = Promise.resolve() // start/stop run one after another
  let wanted = false
  let published = false // this gateway set up `tailscale serve`, so it's ours to remove

  const set = (s) => {
    status = s
    onStatus(publicStatus())
  }
  const publicStatus = () => ({
    ...status,
    devices: status.state === 'on' ? [...devices].filter(([, d]) => Date.now() - d.lastSeen < DEVICE_IDLE_MS).map(([name, d]) => ({ name, os: d.os })) : [],
  })

  // ---- HTTP ----

  function listen() {
    return new Promise((resolve, reject) => {
      const srv = http.createServer(handle)
      srv.once('error', (e) =>
        reject(e.code === 'EADDRINUSE' ? problem(`Port ${PORT} is already in use by another program.`) : e)
      )
      srv.listen(PORT, '127.0.0.1', () => resolve(srv))
    })
  }

  function handle(req, res) {
    const who = String(req.headers['tailscale-user-login'] || '').toLowerCase()
    if (!info || !who || who !== info.owner) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('This Unix belongs to someone else. Only its owner’s Tailscale account can use it.')
    }
    // The Mac app asks this to find the PC: "this is Unix". mobile is always true now; up to 0.9.7 it could be off.
    if (req.method === 'GET' && req.url.split('?')[0] === '/__unix/hello') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({ app: 'unix', mobile: true, version, host: info.host }))
    }
    seen(req)
    const url = new URL(req.url, 'http://x')
    if (url.pathname.startsWith('/ollama/')) return proxyOllama(req, res, url)
    if (url.pathname.startsWith('/__unix/')) return storage(req, res, url.pathname.slice('/__unix'.length))
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      return res.end()
    }
    serveFile(res, url.pathname)
  }

  function deviceName(req) {
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    const known = info.devices.get(ip)
    const ua = String(req.headers['user-agent'] || '')
    const named = known?.name && known.name !== 'localhost' ? known.name : null // some iPhones report that
    const name = named || (/iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Macintosh/.test(ua) ? 'Mac' : 'A device')
    return { name, os: known?.os || '' }
  }

  // Remember which devices are talking to us (shown on the PC's Mobile mode page).
  function seen(req) {
    const { name, os } = deviceName(req)
    const was = devices.get(name)
    const changed = !was || Date.now() - was.lastSeen >= DEVICE_IDLE_MS
    devices.set(name, { os, lastSeen: Date.now() })
    if (changed) onStatus(publicStatus())
    clearTimeout(deviceTimer)
    deviceTimer = setTimeout(() => onStatus(publicStatus()), DEVICE_IDLE_MS + 1000)
  }

  function proxyOllama(req, res, url) {
    const apiPath = url.pathname.slice('/ollama'.length)
    if (!OLLAMA_ROUTES.has(`${req.method} ${apiPath}`)) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: 'Only available on the PC.' }))
    }
    const target = new URL(apiPath + url.search, ollamaUrl)
    const up = http.request(
      target,
      { method: req.method, headers: { 'content-type': req.headers['content-type'] || 'application/json' } },
      (upRes) => {
        res.writeHead(upRes.statusCode, {
          'Content-Type': upRes.headers['content-type'] || 'application/json',
          'Cache-Control': 'no-store',
        })
        upRes.pipe(res)
      }
    )
    up.on('error', () => {
      if (res.headersSent) return res.destroy()
      res.writeHead(502, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'The engine on the PC isn’t running.' }))
    })
    // The phone pressed Stop or went away: drop the request so Ollama stops generating.
    res.on('close', () => {
      if (!res.writableFinished) up.destroy()
    })
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        up.destroy()
        req.destroy()
      }
    })
    req.pipe(up)
  }

  // Chats and projects, stored on the PC so the phone, the Mac and the PC all see the same ones.
  //   GET /chats · PUT /chats/<id> · DELETE /chats/<id> · GET /projects · PUT /projects · GET /folders · PUT /folders
  async function storage(req, res, route) {
    const json = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(body === undefined ? '' : JSON.stringify(body))
    }
    try {
      const s = store()
      const call = route.match(/^\/call\/([a-zA-Z]+:[a-zA-Z]+)$/)
      if (req.method === 'POST' && call) {
        const fn = Object.hasOwn(calls, call[1]) ? calls[call[1]] : null
        if (!fn) return json(404, { error: 'Not available on the phone.' })
        const { args = [] } = (await readBody(req)) || {}
        // The line for the graphics card: the device's name comes from here, not from the page.
        if (call[1].startsWith('queue:')) return json(200, { result: await fn(args?.[0] || {}, deviceName(req).name) })
        return json(200, { result: encode(await fn(...decode(Array.isArray(args) ? args : []))) })
      }
      if (req.method === 'GET' && route === '/events') return events(req, res)
      if ((req.method === 'GET' || req.method === 'HEAD') && route === '/media') return media(req, res)
      const chat = route.match(/^\/chats\/([a-z0-9-]+)$/i)
      const changed = (change) => onStoreChange(change, String(req.headers['x-unix-client'] || 'phone').slice(0, 60))
      if (req.method === 'GET' && chat) return json(200, await s.getChat(chat[1]))
      if (req.method === 'GET' && route === '/chats') return json(200, await s.listChats())
      if (req.method === 'GET' && route === '/projects') return json(200, await s.listProjects())
      if (req.method === 'PUT' && route === '/projects') {
        await s.saveProjects(await readBody(req))
        changed({ kind: 'projects' })
        return json(204)
      }
      if (req.method === 'GET' && route === '/folders') return json(200, (await s.listFolders?.()) || [])
      if (req.method === 'PUT' && route === '/folders' && s.saveFolders) {
        await s.saveFolders(await readBody(req))
        changed({ kind: 'folders' })
        return json(204)
      }
      if (req.method === 'PUT' && chat) {
        const body = await readBody(req)
        if (body?.id !== chat[1]) return json(400, { error: 'Chat id does not match.' })
        await s.saveChat(body)
        changed({ kind: 'chat', id: chat[1] })
        return json(204)
      }
      if (req.method === 'DELETE' && chat) {
        await s.deleteChat(chat[1])
        changed({ kind: 'chat', id: chat[1] })
        return json(204)
      }
      json(404, { error: 'Not found' })
    } catch (e) {
      json(500, { error: e.message })
    }
  }

  // Live updates (image/video progress, engine state) as server-sent events.
  function events(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
    res.write(': connected\n\n')
    const ping = setInterval(() => res.write(': ping\n\n'), 25000) // keeps idle connections open
    const client = { res }
    listeners.add(client)
    req.on('close', () => {
      clearInterval(ping)
      listeners.delete(client)
    })
  }

  // A generated image or video, with range requests (iPhone Safari won't play a video without them).
  // ?download=1 asks the browser to save it as a file instead of showing it.
  function media(req, res) {
    const q = new URL(req.url, 'http://x').searchParams
    const p = q.get('path') || ''
    if (!p || !mediaAllowed(p) || !isFile(p)) {
      res.writeHead(404)
      return res.end()
    }
    const size = fs.statSync(p).size
    const ext = path.extname(p).toLowerCase()
    // Files the AI or the user made (HTML, SVG, code) are shown as text, never run on the app's own address.
    const type = ['.html', '.htm', '.svg', '.js', '.mjs', '.xml'].includes(ext)
      ? 'text/plain; charset=utf-8'
      : MIME[ext] || MEDIA_MIME[ext] || 'application/octet-stream'
    // ?name=: the name to save it under (attachments are stored as <id>-<name>).
    const name = path.basename(q.get('name') || p).replace(/[\x00-\x1f"\\/]/g, '_')
    const disposition = {
      'X-Content-Type-Options': 'nosniff',
      ...(q.get('download') === '1'
        ? { 'Content-Disposition': `attachment; filename="${name.replace(/[^\w.\- ()]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` }
        : {}),
    }
    const range = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/)
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : size - Number(range[2])
      let end = range[1] && range[2] ? Number(range[2]) : size - 1
      start = Math.max(0, start)
      end = Math.min(end, size - 1)
      if (start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` })
        return res.end()
      }
      res.writeHead(206, { ...disposition, 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' })
      if (req.method === 'HEAD') return res.end()
      return fs.createReadStream(p, { start, end }).pipe(res)
    }
    res.writeHead(200, { ...disposition, 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' })
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(p).pipe(res)
  }

  function serveFile(res, urlPath) {
    let rel
    try {
      rel = decodeURIComponent(urlPath).replace(/^\/+/, '')
    } catch {
      rel = ''
    }
    let file = path.join(DIST, rel)
    if (!rel || !file.startsWith(DIST + path.sep) || !isFile(file)) file = path.join(DIST, 'index.html')
    const ext = path.extname(file).toLowerCase()
    if (ext === '.html') {
      // Tell the page it's the remote copy, so it hides PC-only controls like the Mobile mode switch.
      let html
      try {
        html = fs.readFileSync(file, 'utf8')
      } catch {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
        return res.end('The interface isn’t built. Run `npm run build` on the PC.')
      }
      html = html.replace('<head>', '<head><script>window.unixRemote = true</script>')
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' })
      return res.end(html)
    }
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      // Vite puts a content hash in asset names, so they can be cached for good.
      'Cache-Control': rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    fs.createReadStream(file).pipe(res)
  }

  // ---- tailscale serve ----

  async function publish() {
    const existing = await currentServeTarget(info.host)
    if (existing && !String(existing).includes(`:${PORT}`))
      throw problem(
        `Tailscale is already serving something else at https://${info.host}. Remove it with “tailscale serve --https=443 off”, then try again.`
      )
    if (existing) return // already pointing at us (e.g. left over from a crash)
    const r = await ts(['serve', '--bg', '--https=443', TARGET], SERVE_TIMEOUT_MS)
    if (r.ok) return
    const text = `${r.out}\n${r.err}`
    const link = text.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0]
    if (link) throw problem('Tailscale Serve needs to be turned on for your tailnet. Open the link, allow it, then try again.', link)
    throw problem(`Couldn’t publish Unix with Tailscale: ${text.trim().split('\n').pop() || 'unknown error'}`)
  }

  async function unpublish(host) {
    const existing = await currentServeTarget(host)
    if (existing && String(existing).includes(`:${PORT}`)) await ts(['serve', '--https=443', 'off'])
  }

  // ---- on / off ----

  async function start({ quiet = false } = {}) {
    clearTimeout(retryTimer)
    if (!wanted) return
    if (!quiet) set({ state: 'starting' })
    let found = false
    try {
      info = await tailscaleInfo()
      found = true
      if (!server) server = await listen()
      await publish()
      published = true
      const url = `https://${info.host}`
      const qr = 'data:image/svg+xml;utf8,' + encodeURIComponent(await QRCode.toString(url, { type: 'svg', margin: 1 }))
      if (wanted) set({ state: 'on', url, qr })
    } catch (e) {
      await closeServer()
      if (!wanted) return
      set({ state: 'error', error: e.message, link: e.link || null })
      // Tailscale wasn't ready (often it starts after Unix does): look again now and then, without a fuss.
      if (!found && !e.missing) retryTimer = setTimeout(() => queue(() => start({ quiet: true })), 60000)
    }
  }

  async function stop() {
    clearTimeout(retryTimer)
    const host = info?.host
    info = null
    devices.clear()
    clearTimeout(deviceTimer)
    await closeServer()
    // Only remove what this gateway set up: if it never got going (say, the port was taken), the serve entry
    // belongs to someone else.
    if (published) {
      published = false
      try {
        await unpublish(host || (await tailscaleInfo()).host)
      } catch {}
    }
    set({ state: 'off' })
  }

  function closeServer() {
    for (const l of listeners) l.res.end()
    listeners.clear()
    const srv = server
    server = null
    if (!srv) return Promise.resolve()
    return new Promise((resolve) => {
      srv.close(() => resolve())
      srv.closeAllConnections?.()
    })
  }

  const queue = (fn) => (job = job.then(fn, fn))

  return {
    getStatus: publicStatus,
    // Pass a live update to every connected phone or Mac.
    broadcast(channel, data) {
      if (!listeners.size) return
      const line = `data: ${JSON.stringify({ channel, data: encode(data) })}\n\n`
      for (const l of listeners) l.res.write(line)
    },
    // On for as long as Unix is open (main.cjs).
    setEnabled(on) {
      if (on === wanted && status.state !== 'error') return job
      wanted = on
      return queue(() => (on ? start() : stop()))
    },
    retry: () => {
      wanted = true
      return queue(() => start())
    },
    // Before setup is done: remove a serve entry left behind if Unix didn't close cleanly.
    cleanupStale: () => queue(async () => {
      if (wanted) return
      try {
        await unpublish((await tailscaleInfo()).host)
      } catch {}
    }),
    stop: () => {
      wanted = false
      return queue(stop)
    },
    // Last resort on process exit: unpublish synchronously.
    killSync() {
      if (!published) return
      try {
        execFileSync(tailscaleBinary(), ['serve', '--https=443', 'off'], { windowsHide: true, timeout: 3000 })
      } catch {}
    },
  }
}

const MAX_JSON_BYTES = 20 * 1024 * 1024
const MEDIA_MIME = {
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.bmp': 'image/bmp',
}

// Bytes (recorded audio in, spoken audio out) travel inside JSON as { $bytes: base64 }.
function encode(v) {
  if (v instanceof Uint8Array) return { $bytes: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') }
  if (Array.isArray(v)) return v.map(encode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]))
  return v
}
function decode(v) {
  if (v && typeof v === 'object' && typeof v.$bytes === 'string') return Buffer.from(v.$bytes, 'base64')
  if (Array.isArray(v)) return v.map(decode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]))
  return v
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_JSON_BYTES) {
        reject(new Error('Too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'))
      } catch {
        reject(new Error('Bad JSON'))
      }
    })
    req.on('error', reject)
  })
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

module.exports = { createGateway, GATEWAY_PORT: PORT }
