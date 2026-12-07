// The Mac app: a window onto Unix on the owner's PC (Mobile mode). It runs no engines.
//
//   launch ─▶ saved PC address? ─▶ GET https://<pc>/__unix/hello ─▶ Mobile mode on  → open the PC's page
//                │                                                 ├─ Mobile mode off → "Mobile mode is off" (keeps checking)
//                │                                                 └─ no answer       → "Unix on your PC isn't running" (keeps checking)
//                └─ none ─▶ ask the Mac's Tailscale for this user's online Windows devices, try /__unix/hello on each
//                           ─▶ one: save and open it · several: pick one · none: explain, "Try again" / "Enter address"
//
// The page comes from the PC's gateway (electron/gateway.cjs), the same one the phone gets: it already hides the
// Mobile mode switch and runs images, video and voice on the PC. Waiting/choosing screens are mac-connect.html.
// The Windows app (main.cjs) doesn't use this file.
const { app, BrowserWindow, Menu, ipcMain, net, session, shell, systemPreferences } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { execFile } = require('node:child_process')

if (!app.requestSingleInstanceLock()) app.exit(0)

app.setName('Unix')
// Same folder in development (`electron electron/mac.cjs` would otherwise use "Electron") and in the packaged app.
app.setPath('userData', path.join(app.getPath('appData'), 'Unix'))
const ICON = app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '..', 'build', 'icon.png')
const CONNECT_PAGE = path.join(__dirname, 'mac-connect.html')
const SETTINGS_FILE = path.join(app.getPath('userData'), 'mac-settings.json')
const HELLO_TIMEOUT_MS = 6000
const RECHECK_MS = 8000

// ---- settings: { pcUrl, pcName, bounds } ----

let settings = {}
try {
  settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) || {}
} catch {}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true })
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2))
  } catch {}
}

// ---- Tailscale ----

function tailscaleBinary() {
  return (
    ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'].find((p) =>
      fs.existsSync(p)
    ) || null
  )
}

// This Mac's Tailscale: { suffix, pcs: [{ name, host }] } with pcs = this user's online Windows devices,
// or { problem } when Tailscale isn't installed, running or signed in.
function tailscaleStatus() {
  const bin = tailscaleBinary()
  if (!bin) return Promise.resolve({ problem: 'missing' })
  return new Promise((resolve) => {
    execFile(bin, ['status', '--json'], { timeout: 10000 }, (_err, stdout) => {
      let s
      try {
        s = JSON.parse(String(stdout))
      } catch {
        return resolve({ problem: 'stopped' })
      }
      if (s.BackendState === 'NeedsLogin') return resolve({ problem: 'signedOut' })
      if (s.BackendState !== 'Running') return resolve({ problem: 'stopped' })
      const me = s.Self?.UserID
      const pcs = Object.values(s.Peer || {})
        .filter((p) => p.Online && p.UserID === me && String(p.OS).toLowerCase() === 'windows' && p.DNSName)
        .map((p) => ({ name: p.HostName, host: p.DNSName.replace(/\.$/, '') }))
      resolve({ suffix: s.MagicDNSSuffix || String(s.Self?.DNSName || '').split('.').slice(1).join('.').replace(/\.$/, ''), pcs })
    })
  })
}

// Ask a PC whether Unix is there: { state: 'on' | 'off' | 'notMine' | 'unreachable', name? }.
async function hello(url) {
  try {
    const r = await net.fetch(new URL('/__unix/hello', url).toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(HELLO_TIMEOUT_MS),
    })
    if (r.status === 403) return { state: 'notMine' }
    if (r.status === 503 && r.headers.get('X-Unix-Mobile') === 'off') return { state: 'off' } // Unix 0.8.1 and older
    if (r.status === 404 && String(r.headers.get('content-type')).includes('json')) return olderUnix(url)
    if (!r.ok) return { state: 'unreachable' } // 502 from Tailscale: Unix closed without cleaning up
    const body = await r.json().catch(() => null)
    if (body?.app !== 'unix') return { state: 'unreachable' }
    return { state: body.mobile ? 'on' : 'off' }
  } catch {
    return { state: 'unreachable' }
  }
}

// Unix 0.8.1 and older have no /__unix/hello (their gateway answers it with a JSON 404): it's Unix if the
// home-screen manifest is Unix's.
async function olderUnix(url) {
  try {
    const r = await net.fetch(new URL('/manifest.webmanifest', url).toString(), { cache: 'no-store', signal: AbortSignal.timeout(HELLO_TIMEOUT_MS) })
    const m = r.ok ? await r.json().catch(() => null) : null
    return { state: m && /unix/i.test(m.name || m.short_name || '') ? 'on' : 'unreachable' }
  } catch {
    return { state: 'unreachable' }
  }
}

// "ivean-pc", "ivean-pc.tailxxxx.ts.net" or a full URL → https://ivean-pc.tailxxxx.ts.net
function normalizeAddress(text, suffix) {
  let t = String(text || '').trim()
  if (!t) return null
  if (!/^https?:\/\//i.test(t)) t = 'https://' + t
  let u
  try {
    u = new URL(t)
  } catch {
    return null
  }
  if (!u.hostname.includes('.') && suffix) u.hostname = `${u.hostname}.${suffix}`
  return `https://${u.host}`
}

const nameOf = (url) => {
  try {
    return new URL(url).hostname.split('.')[0]
  } catch {
    return url
  }
}

// ---- window ----

let win = null
let recheckTimer = null
let busy = false // a discovery or connect is running
let lastSuffix = '' // this tailnet's MagicDNS name, for addresses typed without it

function createWindow() {
  const b = settings.bounds || {}
  win = new BrowserWindow({
    width: b.width || 1280,
    height: b.height || 820,
    x: b.x,
    y: b.y,
    minWidth: 380,
    minHeight: 500,
    backgroundColor: '#1a1c21',
    title: 'Unix',
    webPreferences: {
      preload: path.join(__dirname, 'mac-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  })
  const keepBounds = () => {
    if (!win.isMinimized() && !win.isFullScreen()) {
      settings.bounds = win.getBounds()
      saveSettings()
    }
  }
  win.on('resized', keepBounds)
  win.on('moved', keepBounds)

  // Pages from the PC may open their own files (images, videos) in a new window; other links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (onPc(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true } } }
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (onPc(url) || url.startsWith('file:')) return
    e.preventDefault()
    if (/^https?:/.test(url)) shell.openExternal(url)
  })
  // The PC's page couldn't load at all (first visit, so no service worker yet): show our own page.
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && onPc(url)) waitFor(settings.pcUrl, 'unreachable')
  })
  win.webContents.on('did-navigate', (_e, url, httpCode) => {
    if (!onPc(url)) return
    if (httpCode === 503) waitFor(settings.pcUrl, 'off')
    else if (httpCode >= 502 && httpCode <= 504) waitFor(settings.pcUrl, 'unreachable')
  })
  win.on('closed', () => (win = null))
}

const onPc = (url) => {
  try {
    return !!settings.pcUrl && new URL(url).origin === new URL(settings.pcUrl).origin
  } catch {
    return false
  }
}

// Show the connect page in a given state. It's loaded once and then told about changes.
let pageReady = null
function show(state) {
  clearTimeout(recheckTimer)
  if (!win) return
  const send = () => win?.webContents.send('mac:state', state)
  if (!win.webContents.getURL().startsWith('file:')) {
    pageReady = win.loadFile(CONNECT_PAGE).then(send, () => {})
  } else (pageReady || Promise.resolve()).then(send)
}

function openPc(url) {
  clearTimeout(recheckTimer)
  settings.pcUrl = url
  saveSettings()
  win?.loadURL(url)
}

// Known PC, not ready: say why and keep checking until it is.
function waitFor(url, state) {
  show({ screen: state, pc: settings.pcName || nameOf(url) })
  recheckTimer = setTimeout(() => connect(url, { quiet: true }), RECHECK_MS)
}

async function connect(url, { quiet = false } = {}) {
  if (busy) return
  busy = true
  try {
    if (!quiet) show({ screen: 'checking', pc: settings.pcName || nameOf(url) })
    const r = await hello(url)
    if (r.state === 'on') return openPc(url)
    if (r.state === 'notMine') return show({ screen: 'notMine', pc: nameOf(url) })
    waitFor(url, r.state)
  } finally {
    busy = false
  }
}

async function discover() {
  if (busy) return
  busy = true
  try {
    show({ screen: 'searching' })
    const ts = await tailscaleStatus()
    if (ts.problem) return show({ screen: 'tailscale', problem: ts.problem })
    lastSuffix = ts.suffix
    const found = await Promise.all(ts.pcs.map(async (pc) => ({ ...pc, url: `https://${pc.host}`, ...(await hello(`https://${pc.host}`)) })))
    const unix = found.filter((p) => p.state === 'on' || p.state === 'off')
    if (unix.length === 1) {
      const pc = unix[0]
      settings.pcUrl = pc.url
      settings.pcName = pc.name
      saveSettings()
      return pc.state === 'on' ? openPc(pc.url) : waitFor(pc.url, 'off')
    }
    if (unix.length > 1) return show({ screen: 'pick', pcs: unix.map(({ name, url, state }) => ({ name, url, state })) })
    show({ screen: 'none', pcs: ts.pcs.map((p) => p.name) })
  } finally {
    busy = false
  }
}

function findAgain() {
  busy = false
  delete settings.pcUrl
  delete settings.pcName
  saveSettings()
  discover()
}

// ---- connect page → main (only from our own file:// page, never from the PC's) ----

const fromConnectPage = (e) => String(e.senderFrame?.url || '').startsWith('file:')
ipcMain.on('mac:retry', (e) => {
  if (!fromConnectPage(e)) return
  settings.pcUrl ? connect(settings.pcUrl) : discover()
})
ipcMain.on('mac:findAgain', (e) => fromConnectPage(e) && findAgain())
ipcMain.on('mac:pick', (e, pc) => {
  if (!fromConnectPage(e) || typeof pc?.url !== 'string' || !/^https:\/\//.test(pc.url)) return
  settings.pcUrl = pc.url
  settings.pcName = String(pc.name || nameOf(pc.url))
  saveSettings()
  connect(pc.url)
})
ipcMain.handle('mac:enter', async (e, text) => {
  if (!fromConnectPage(e)) return { error: 'Not allowed.' }
  if (!lastSuffix) lastSuffix = (await tailscaleStatus()).suffix || ''
  const url = normalizeAddress(text, lastSuffix)
  if (!url) return { error: 'That doesn’t look like an address. It looks like https://your-pc.tailnet-name.ts.net.' }
  const r = await hello(url)
  if (r.state === 'notMine') return { error: 'That Unix belongs to someone else. Use the address shown on your own PC.' }
  if (r.state === 'unreachable') return { error: 'Couldn’t reach Unix at that address. Check that Unix is open on the PC and Mobile mode is on.' }
  settings.pcUrl = url
  settings.pcName = nameOf(url)
  saveSettings()
  r.state === 'on' ? openPc(url) : waitFor(url, 'off')
  return { ok: true }
})
ipcMain.on('mac:open', (e, url) => {
  if (fromConnectPage(e) && /^https:\/\//.test(String(url))) shell.openExternal(String(url))
})

// ---- microphone and downloads ----

function setUpSession() {
  const ses = session.defaultSession
  // Only the PC's page may use the microphone (voice input). macOS asks the user the first time.
  ses.setPermissionRequestHandler(async (wc, permission, cb, details) => {
    if (!onPc(details.requestingUrl || wc.getURL())) return cb(false)
    if (permission === 'media') {
      if (details.mediaTypes?.includes('video')) return cb(false)
      return cb(await systemPreferences.askForMediaAccess('microphone'))
    }
    cb(permission === 'clipboard-sanitized-write' || permission === 'fullscreen')
  })
  ses.setPermissionCheckHandler((_wc, permission, origin) => {
    if (!onPc(origin)) return false
    return permission === 'media' || permission === 'clipboard-sanitized-write' || permission === 'fullscreen'
  })
  // Saving a generated image or video: ask where, starting in Downloads.
  ses.on('will-download', (_e, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), item.getFilename()) })
  })
}

// ---- menu ----

function buildMenu() {
  const template = [
    {
      label: 'Unix',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Find my PC again', click: () => win && findAgain() },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- app ----

app.whenReady().then(() => {
  if (!app.isPackaged && app.dock) app.dock.setIcon(ICON)
  app.setAboutPanelOptions({ applicationName: 'Unix', applicationVersion: app.getVersion(), credits: 'A window onto Unix on your PC.' })
  setUpSession()
  buildMenu()
  createWindow()
  settings.pcUrl ? connect(settings.pcUrl) : discover()
})

app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

// Mac convention: closing the window keeps the app in the Dock; clicking the Dock icon opens it again.
app.on('activate', () => {
  if (win) return
  createWindow()
  settings.pcUrl ? connect(settings.pcUrl) : discover()
})
app.on('window-all-closed', () => clearTimeout(recheckTimer))
