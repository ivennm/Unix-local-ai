// Electron shell for Unix: window + file-based storage in user-chosen folders.
const { app, BrowserWindow, ipcMain, dialog, shell, session, protocol, net, nativeTheme, powerSaveBlocker } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const os = require('node:os')
const fs = require('node:fs/promises')
const { createEngine, OLLAMA_URL } = require('./ollama-process.cjs')
const { scanHardware, freeDiskGb } = require('./hardware.cjs')
const { ensureRuntime, runtimeStatus } = require('./runtime.cjs')
const { listModelsOnDisk, createPuller } = require('./models.cjs')
const comfyLib = require('./comfy.cjs')
const voiceLib = require('./voice.cjs')
const searxLib = require('./searxng.cjs')
const { createWebSearch } = require('./search.cjs')
const dl = require('./downloads.cjs')
const { createUpdater } = require('./updater.cjs')
const { createGateway } = require('./gateway.cjs')
const { createFiles } = require('./files.cjs')
const { createBackups } = require('./backups.cjs')
const { createChatFiles, LOCKED_DIR } = require('./chatFiles.cjs')
const { createWorkspaces } = require('./workspace.cjs')
const { createLocalModels } = require('./localModels.cjs')
const { createGpuQueue } = require('./gpuQueue.cjs')
const CATALOG = require('./catalog.json')

// Generated images/videos are shown in the page through unix-media://file/?path=… (see protocol.handle below).
protocol.registerSchemesAsPrivileged([
  { scheme: 'unix-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
])

// One app, one Ollama: a second launch just focuses the open window.
if (!app.requestSingleInstanceLock()) app.exit(0)

// Same id as build.appId: Windows then ties the window to the installed shortcuts, so the taskbar
// shows the Unix icon instead of Electron's.
app.setAppUserModelId('local.unix.chat')
// Window/taskbar icon: packaged → resources/icon.png (extraResources), from source → build/icon.png.
const APP_ICON = app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '..', 'build', 'icon.png')

const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json')
const DEFAULTS = () => ({
  chatsDir: path.join(app.getPath('documents'), 'Unix', 'Chats'),
  imagesDir: path.join(app.getPath('documents'), 'Unix', 'Images'),
  filesDir: path.join(app.getPath('documents'), 'Unix', 'Files'),
})

const MODEL_NAME = /^[\w.\-:/]+$/

// Settings saved by setup (Phase 4):
//   setupDone: boolean, setupStage: 'download' while setup is downloading (so a restart resumes there),
//   modelsDir: Ollama's models folder (OLLAMA_MODELS), features: { [featureId]: catalog model id } the user picked,
//   pendingPulls: model names requested but not finished (shown as "Download incomplete").
let settings
let mainWindow = null

const send = (channel, data) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data)
  if (REMOTE_EVENTS.has(channel)) gateway?.broadcast(channel, data)
}

// Features a phone or Mac in Mobile mode may use, through the gateway (electron/gateway.cjs): the same
// functions the PC window calls over IPC. share() registers both. Downloads, folders and settings stay PC-only.
const remoteCalls = {}
function share(name, fn) {
  ipcMain.handle(name, (_e, ...args) => fn(...args))
  remoteCalls[name] = fn
}
// Live updates the phone needs: image/video progress, the image engine's state and web search's state.
const REMOTE_EVENTS = new Set(['media:progress', 'comfy:status', 'web:status', 'workspace:output', 'update:status', 'queue:update'])

// Whose turn it is on the graphics card, for this window and every device (electron/gpuQueue.cjs). The gateway adds
// the device's name to a phone's calls; calls from this window are the PC's.
const gpuQueue = createGpuQueue({ onChange: (s) => send('queue:update', s) })
const QUEUE_CALLS = ['join', 'start', 'beat', 'leave', 'bye', 'snapshot']
for (const name of QUEUE_CALLS) {
  ipcMain.handle(`queue:${name}`, (_e, req) => gpuQueue[name]({ ...req, device: 'the PC', local: true }))
  remoteCalls[`queue:${name}`] = (req, device) => gpuQueue[name]({ ...req, device, local: false })
}
// A chat, the projects or the folders were changed on one device: the others read them again. by: who did it.
// Only the id is sent, never what's in the chat.
function chatsChanged(change, by) {
  if (by !== 'pc' && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('chats:changed', { ...change, by })
  gateway.broadcast('chats:changed', { ...change, by })
}

// Mobile mode: serves the interface and chat to the owner's phone/Mac over Tailscale (electron/gateway.cjs).
// Keep the PC from sleeping while Mobile mode serves a phone. The screen may still turn off.
let awakeId = null
function keepAwake(on) {
  if (on && awakeId === null) awakeId = powerSaveBlocker.start('prevent-app-suspension')
  if (!on && awakeId !== null) {
    powerSaveBlocker.stop(awakeId)
    awakeId = null
  }
}
const gateway = createGateway({
  ollamaUrl: OLLAMA_URL,
  version: app.getVersion(),
  onStatus: (s) => {
    keepAwake(s.state === 'on')
    send('mobile:status', s)
  },
  store: () => chatStore,
  onStoreChange: chatsChanged,
  calls: remoteCalls,
  mediaAllowed: (p) => inMediaRoot(p) || inThemeGifs(p) || attachments.inFiles(p) || workspaces.inAny(p), // generated files, theme GIFs, attachments, working folders
})
ipcMain.handle('mobile:status', () => gateway.getStatus())
ipcMain.handle('mobile:retry', () => gateway.retry())

const engine = createEngine({
  userData: app.getPath('userData'),
  getModelsDir: () => settings?.modelsDir || null, // null = Ollama's default (~/.ollama/models)
  onStatus: (status) => send('engine:status', status),
})

// Downloads: Ollama models go through Ollama's /api/pull; image/video models are plain file downloads.
// Both report into one jobs map (keyed by catalog model name), sent to the page as 'pull:progress'.
const allJobs = () => ({ ...puller.snapshot(), ...files.snapshot() })
function onJobsChange() {
  const jobs = allJobs()
  // Remember unfinished downloads across restarts. Finished or skipped ones are forgotten.
  const pending = new Set(settings.pendingPulls || [])
  for (const [model, j] of Object.entries(jobs)) {
    if (j.state === 'done' || j.state === 'cancelled') pending.delete(model)
    else pending.add(model)
  }
  setPending([...pending])
  send('pull:progress', { jobs, pending: settings.pendingPulls || [] })
}
const puller = createPuller({
  url: OLLAMA_URL,
  onChange: onJobsChange,
  onPendingChange: () => {},
  // Split-GGUF models (catalog ggufParts) are downloaded and imported by electron/ggufParts.cjs.
  getEntry: (model) => CATALOG.models.find((m) => m.ggufParts && m.model === model) || null,
  getModelsDir: () => currentModelsDir(),
})
// Catalog entries downloaded as plain files/archives (image, video, voice) rather than through Ollama.
const fileEntry = (model) => CATALOG.models.find((m) => (m.files || m.archive) && m.model === model)
// Image/video models the user put in the models folder themselves.
const localModels = createLocalModels({ getModelsDir: () => currentModelsDir(), catalog: CATALOG })
const userData = app.getPath('userData')
const RUNTIMES = {
  comfyui: {
    name: 'the image engine (ComfyUI)',
    installed: () => comfyLib.comfyRuntimeStatus(userData).installed,
    sizeBytes: comfyLib.comfyRuntimeStatus(userData).sizeBytes,
    ensure: (o) => comfyLib.ensureComfyRuntime(userData, o),
  },
  voice: {
    name: 'the voice engine (sherpa-onnx)',
    installed: () => voiceLib.voiceRuntimeStatus(userData).installed,
    sizeBytes: voiceLib.voiceRuntimeStatus(userData).sizeBytes,
    ensure: (o) => voiceLib.ensureVoiceRuntime(userData, o),
  },
}
const files = dl.createFileQueue({
  getModelsDir: () => currentModelsDir(),
  getEntry: fileEntry,
  runtimeFor: (entry) => RUNTIMES[entry.store] || null,
  onChange: onJobsChange,
})

// ComfyUI (image/video). Started on first use, stopped with the app.
const comfy = comfyLib.createComfy({
  userData: app.getPath('userData'),
  getModelsDir: () => currentModelsDir(),
  onStatus: (status) => send('comfy:status', status),
})

// Web search (Settings → Internet). settings.webSearch: on/off (off until the user turns it on);
// settings.searchEnginesOff: engine names the user switched off. The engine runs only while search is on.
const searx = searxLib.createSearchEngine({
  userData,
  getDisabled: () => settings?.searchEnginesOff || [],
  onStatus: () => send('web:status', webStatus()),
})
let engineReport = {}
const webSearch = createWebSearch({
  getUrl: async () => {
    if (!settings.webSearch) throw new Error('Web search is turned off in Settings → Internet.')
    await searx.start()
    const s = searx.getStatus()
    if (s.state !== 'ready') throw new Error(s.error || 'The search engine is not running.')
    return s.url
  },
  onEngines: (report) => {
    engineReport = report
    send('web:status', webStatus())
  },
})
let webInstall = null // { completed, total, stage } while installing
function webStatus() {
  const rt = searxLib.searchRuntimeStatus(userData)
  return {
    enabled: !!settings?.webSearch,
    installed: rt.installed,
    sizeBytes: rt.sizeBytes,
    install: webInstall,
    engine: searx.getStatus(),
    engines: searxLib.ENGINES.map((e) => ({
      ...e,
      on: !(settings?.searchEnginesOff || []).includes(e.name),
      ...engineReport[e.name],
    })),
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

// Write to a temp file then rename, so a crash mid-write never leaves a half-written chat.
// Writes to the same file are queued, so two quick saves of one chat can't race on the temp file
// (the second rename used to fail with ENOENT) and the last save always wins.
const writeQueues = new Map()
let tmpCounter = 0
function writeJson(file, data) {
  const text = JSON.stringify(data, null, 2)
  const run = async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}-${++tmpCounter}.tmp`
    await fs.writeFile(tmp, text, 'utf8')
    await fs.rename(tmp, file)
  }
  const next = (writeQueues.get(file) || Promise.resolve()).catch(() => {}).then(run)
  writeQueues.set(file, next)
  next.finally(() => writeQueues.get(file) === next && writeQueues.delete(file)).catch(() => {})
  return next
}

// Working on the interface from a Mac (`npm run app:dev`): setup downloads Windows engines, so it is
// skipped and the app uses the Mac's own Ollama (see ollama-process.cjs). Never true in the Windows app.
const DEV_NOT_WINDOWS = !app.isPackaged && process.platform !== 'win32'

async function loadSettings() {
  settings = { ...DEFAULTS(), ...(await readJson(SETTINGS_FILE, {})) }
  if (DEV_NOT_WINDOWS) {
    settings.setupDone = true
    delete settings.setupStage
  }
  // Setup was finished but Unix's own Ollama is gone (e.g. uninstalled and reinstalled):
  // reopen setup at the Download step, which fetches it again and re-checks the models.
  if (!DEV_NOT_WINDOWS && settings.setupDone && !runtimeStatus(app.getPath('userData')).installed && settings.features && settings.modelsDir) {
    settings.setupDone = false
    settings.setupStage = 'download'
    await writeJson(SETTINGS_FILE, settings)
  }
  await writeUninstallHint()
  await fs.mkdir(path.join(settings.chatsDir, 'chats'), { recursive: true }).catch(() => {})
  await fs.mkdir(settings.imagesDir, { recursive: true }).catch(() => {})
}

const chatsFolder = () => path.join(settings.chatsDir, 'chats')
const projectsFile = () => path.join(settings.chatsDir, 'projects.json')
// Chats, and the sidebar folders (folders.json; Recents is the built-in one). A folder can have a password that hides
// its chats in the app; their files are kept apart in "Locked chats" (electron/chatFiles.cjs).
const chatFiles = createChatFiles({ getDir: () => settings.chatsDir, readJson, writeJson })
const sortChats = async () => {
  await chatFiles.sort()
  await backups.sort(chatFiles.lockState)
}

ipcMain.handle('settings:get', () => settings)

ipcMain.handle('dialog:pickFolder', async (e, title) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: title || 'Choose a folder',
    properties: ['openDirectory', 'createDirectory'],
  })
  return r.canceled ? null : r.filePaths[0]
})

// Move chat storage: copy everything that isn't already at the destination, keep the old copy.
ipcMain.handle('settings:setChatsDir', async (_e, dir) => {
  const dest = path.join(dir, 'chats')
  await fs.mkdir(dest, { recursive: true })
  const files = await fs.readdir(chatsFolder()).catch(() => [])
  for (const f of files.filter((f) => f.endsWith('.json'))) {
    await fs.copyFile(path.join(chatsFolder(), f), path.join(dest, f), fs.constants.COPYFILE_EXCL).catch(() => {})
  }
  for (const f of ['projects.json', 'folders.json']) {
    await fs.copyFile(path.join(settings.chatsDir, f), path.join(dir, f), fs.constants.COPYFILE_EXCL).catch(() => {})
  }
  // Backups come along too (backups.cjs); ones already there are kept.
  await fs.cp(backups.dir(), path.join(dir, 'Backup chats'), { recursive: true, force: false, errorOnExist: false }).catch(() => {})
  await fs.cp(path.join(settings.chatsDir, LOCKED_DIR), path.join(dir, LOCKED_DIR), { recursive: true, force: false, errorOnExist: false }).catch(() => {})
  settings.chatsDir = dir
  await writeJson(SETTINGS_FILE, settings)
  await sortChats().catch(() => {})
  return settings
})

// Attachments go to the new folder from now on; earlier ones stay where they are and keep working.
ipcMain.handle('settings:setFilesDir', async (_e, dir) => {
  await fs.mkdir(dir, { recursive: true })
  settings.pastFilesDirs = [...new Set([...(settings.pastFilesDirs || []), settings.filesDir])]
  settings.filesDir = dir
  await writeJson(SETTINGS_FILE, settings)
  return settings
})

ipcMain.handle('settings:setImagesDir', async (_e, dir) => {
  await fs.mkdir(dir, { recursive: true })
  const oldGifs = themeGifsRoot()
  // Older chats still show images saved in earlier folders.
  settings.pastImagesDirs = [...new Set([...(settings.pastImagesDirs || []), settings.imagesDir])]
  settings.imagesDir = dir
  await writeJson(SETTINGS_FILE, settings)
  // theme-gifs lives next to the images folder, so it moves with it (copied; files already there are kept).
  if (path.resolve(oldGifs).toLowerCase() !== path.resolve(themeGifsRoot()).toLowerCase()) {
    await fs.cp(oldGifs, themeGifsRoot(), { recursive: true, force: false, errorOnExist: false }).catch(() => {})
  }
  return settings
})

// ---------- Theme GIFs ----------
// <folder next to Images>/theme-gifs/<theme id>/{inchat,outchat}/. "outchat" plays in the sidebar,
// "inchat" as reactions inside chats. GIFs bundled with the app (build/theme-gifs) are copied in once per theme.
const GIF_KINDS = ['inchat', 'outchat']
const GIF_EXT = /\.(gif|png|webp|jpe?g|apng)$/i
const THEME_ID = /^[a-z0-9-]+$/
const themeGifsRoot = () => path.join(path.dirname(settings.imagesDir), 'theme-gifs')
const bundledGifsDir = () =>
  app.isPackaged ? path.join(process.resourcesPath, 'theme-gifs') : path.join(__dirname, '..', 'build', 'theme-gifs')
const GIFS_README = `Theme GIFs for Unix

Each theme has its own folder (named by the theme's id, e.g. "custard" is the Cute theme):
  inchat   GIFs sent as reactions inside a chat
  outchat  GIFs shown in the sidebar, above Settings

File names decide when a GIF is used. Words in the name are its keywords:
  sad.gif, sad-shocked.gif   used when the chat is about something sad
  morning.gif                shown on a new chat in the morning
  listening-to-music.gif     (outchat) shown while a reply is being written
A name made of random characters (e.g. 6a32b163.gif) fits anything and is used now and then.
Time words (morning, afternoon, evening, night) match the time of day.

Extra keywords: add a keywords.json next to the GIFs, for example
  { "sad.gif": ["upset", "cry", "lonely"] }

New files show up when you switch back to Unix.
`

async function ensureThemeGifs(ids) {
  const root = themeGifsRoot()
  for (const id of ids.filter((i) => THEME_ID.test(i))) {
    for (const kind of GIF_KINDS) await fs.mkdir(path.join(root, id, kind), { recursive: true })
  }
  await fs.writeFile(path.join(root, 'README.txt'), GIFS_README, { flag: 'wx' }).catch(() => {})
  const seeded = new Set(settings.themeGifsSeeded || [])
  const bundled = await fs.readdir(bundledGifsDir()).catch(() => [])
  let changed = false
  for (const id of bundled.filter((i) => THEME_ID.test(i) && !seeded.has(i))) {
    await fs.cp(path.join(bundledGifsDir(), id), path.join(root, id), { recursive: true, force: false, errorOnExist: false })
    seeded.add(id)
    changed = true
  }
  if (changed) {
    settings.themeGifsSeeded = [...seeded]
    await writeJson(SETTINGS_FILE, settings)
  }
}
const inThemeGifs = (p) =>
  path.resolve(p).toLowerCase().startsWith(path.resolve(themeGifsRoot()).toLowerCase() + path.sep)

ipcMain.handle('themeGifs:init', (_e, ids) => ensureThemeGifs(Array.isArray(ids) ? ids.map(String) : []).catch(() => {}))
// { dir, inchat: [{ file, path, keywords }], outchat: [...] } for one theme.
share('themeGifs:list', async (id) => {
  if (!THEME_ID.test(String(id))) return null
  const dir = path.join(themeGifsRoot(), String(id))
  const out = { dir }
  for (const kind of GIF_KINDS) {
    const folder = path.join(dir, kind)
    const files = (await fs.readdir(folder).catch(() => [])).filter((f) => GIF_EXT.test(f)).sort()
    const keywords = await readJson(path.join(folder, 'keywords.json'), {})
    out[kind] = files.map((file) => ({
      file,
      path: path.join(folder, file),
      keywords: Array.isArray(keywords?.[file]) ? keywords[file].map(String) : [],
    }))
  }
  return out
})
ipcMain.handle('themeGifs:open', async (_e, id) => {
  if (!THEME_ID.test(String(id))) return
  await ensureThemeGifs([String(id)]).catch(() => {})
  return shell.openPath(path.join(themeGifsRoot(), String(id)))
})

// Hardware doesn't change while the app runs, so scan once unless asked to re-scan.
let hardware = null
share('hardware:scan', async (force) => {
  if (!hardware || force) hardware = scanHardware()
  return hardware
})
ipcMain.handle('disk:free', (_e, dir) => freeDiskGb(String(dir)))

// The uninstaller (build/installer.nsh) offers to delete the models folder. It reads the path from this
// file (UTF-16LE, no BOM). It is only written for a folder no other Ollama install uses.
async function writeUninstallHint() {
  const file = path.join(app.getPath('userData'), 'uninstall-models-dir.txt')
  const dir = settings.modelsDir
  if (dir && !samePath(dir, systemModelsDir())) await fs.writeFile(file, Buffer.from(dir, 'utf16le')).catch(() => {})
  else await fs.rm(file, { force: true }).catch(() => {})
}

function setPending(list) {
  if (list.join('|') === (settings.pendingPulls || []).join('|')) return
  settings.pendingPulls = list
  writeJson(SETTINGS_FILE, settings).catch(() => {})
}

// The folder Ollama uses when the user hasn't picked one, and the one a separately installed Ollama uses.
const systemModelsDir = () => process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models')
const currentModelsDir = () => settings.modelsDir || systemModelsDir()
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

// ---------- Setup (first run) ----------

// Where an existing Ollama install keeps its models, if it has any.
async function existingOllamaModels() {
  const dir = process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models')
  const models = await listModelsOnDisk(dir)
  return models.length ? { dir, models } : null
}

ipcMain.handle('setup:info', async () => ({
  suggestedModelsDir: path.join(app.getPath('documents'), 'Unix', 'Models'),
  existing: await existingOllamaModels(),
  runtime: runtimeStatus(app.getPath('userData')),
  comfyRuntime: comfyLib.comfyRuntimeStatus(app.getPath('userData')),
  voiceRuntime: voiceLib.voiceRuntimeStatus(app.getPath('userData')),
}))

ipcMain.handle('models:onDisk', (_e, dir) => listModelsOnDisk(String(dir)))

const SETUP_KEYS = ['modelsDir', 'features', 'setupStage', 'setupDone']
ipcMain.handle('settings:update', async (_e, patch) => {
  const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => SETUP_KEYS.includes(k)))
  const dirChanged = 'modelsDir' in clean && clean.modelsDir !== settings.modelsDir
  if (clean.modelsDir) await fs.mkdir(clean.modelsDir, { recursive: true })
  Object.assign(settings, clean)
  await writeJson(SETTINGS_FILE, settings)
  await writeUninstallHint()
  if (clean.setupDone) startMobile() // status arrives as 'mobile:status'
  // Ollama reads OLLAMA_MODELS at startup, so a new folder needs a restart.
  const running = ['ready', 'starting'].includes(engine.getStatus().state)
  if (dirChanged && running) await engine.restart()
  return settings
})

let runtimeJob = null
ipcMain.handle('runtime:status', () => runtimeStatus(app.getPath('userData')))
ipcMain.handle('runtime:ensure', () => {
  if (!runtimeJob) {
    runtimeJob = (async () => {
      try {
        if (!hardware) hardware = scanHardware()
        const hw = await hardware
        await ensureRuntime(app.getPath('userData'), {
          gpuVendor: hw.gpu?.vendor || null,
          onProgress: (p) => send('runtime:progress', p),
        })
        return { ok: true }
      } catch (e) {
        send('runtime:progress', { stage: 'error', error: String(e.message || e) })
        return { ok: false, error: String(e.message || e) }
      } finally {
        runtimeJob = null
      }
    })()
  }
  return runtimeJob
})

// Starts Ollama if it isn't running; resolves once it's ready (or failed).
ipcMain.handle('engine:start', async () => {
  if (engine.getStatus().state !== 'ready') await engine.start()
  return engine.getStatus()
})

ipcMain.handle('pull:start', (_e, models) => {
  const list = (models || []).map(String).filter((m) => MODEL_NAME.test(m))
  files.start(list.filter((m) => fileEntry(m)))
  puller.start(list.filter((m) => !fileEntry(m)))
})
ipcMain.handle('pull:cancel', (_e, model) => {
  const m = String(model)
  if (fileEntry(m)) files.cancel(m)
  else puller.cancel(m)
})
// Forget an unfinished download (it stops showing as "Download incomplete").
ipcMain.handle('pull:forget', (_e, model) => {
  const m = String(model)
  if (fileEntry(m)) files.cancel(m)
  else puller.cancel(m)
  setPending((settings.pendingPulls || []).filter((x) => x !== m))
  send('pull:progress', { jobs: allJobs(), pending: settings.pendingPulls })
})

// ---------- Settings → Models ----------

ipcMain.handle('models:info', async () => {
  const dir = currentModelsDir()
  // Real disk use: models can share files (e.g. an alias of another model), so sum the blob files once.
  const blobs = [
    ...(await listFiles(path.join(dir, 'blobs'))),
    ...(await listFiles(path.join(dir, 'comfyui'))),
    ...(await listFiles(path.join(dir, 'voice'))),
  ]
  return {
    dir,
    usedGb: blobs.reduce((n, f) => n + f.size, 0) / 1e9,
    // A separately installed Ollama (e.g. the one Cline uses) reads the same folder.
    shared: samePath(dir, systemModelsDir()),
    freeGb: await freeDiskGb(dir),
  }
})

ipcMain.handle('models:delete', async (_e, model) => {
  const name = String(model)
  if (localModels.isFound(name)) {
    await comfy.stop() // release file handles before deleting
    return localModels.remove(name).catch((e) => ({ ok: false, error: String(e.message || e) }))
  }
  if (!MODEL_NAME.test(name)) return { ok: false, error: 'Bad model name' }
  const entry = fileEntry(name)
  if (entry) {
    if (entry.store === 'comfyui') await comfy.stop() // release file handles before deleting
    // Files the user added themselves may need the same text encoder and VAE: those stay.
    const found = (await localModels.scan().catch(() => null))?.models || []
    await dl.deleteEntry(currentModelsDir(), entry, { models: [...CATALOG.models, ...found] })
    setPending((settings.pendingPulls || []).filter((m) => m !== name))
    return { ok: true }
  }
  try {
    const r = await fetch(`${OLLAMA_URL}/api/delete`, { method: 'DELETE', body: JSON.stringify({ model: name }) })
    if (!r.ok && r.status !== 404) return { ok: false, error: `Ollama /api/delete: HTTP ${r.status}` }
    setPending((settings.pendingPulls || []).filter((m) => m !== name))
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  }
})

async function listFiles(root) {
  const out = []
  const entries = await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
  for (const f of entries) {
    if (!f.isFile() || f.name.includes('-partial')) continue
    const full = path.join(f.parentPath ?? f.path, f.name)
    const { size } = await fs.stat(full)
    out.push({ rel: path.relative(root, full), size })
  }
  return out
}

// Switch the models folder. copy=true copies everything Ollama has stored (the whole folder, as is),
// skipping files that are already there. The old folder is kept; the user can delete it afterwards.
let moving = false
ipcMain.handle('models:move', async (_e, destDir, copy) => {
  if (moving) return { ok: false, error: 'Already moving.' }
  if (puller.pending().length || files.pending().length) {
    return { ok: false, error: 'Wait for the downloads to finish (or cancel them) first.' }
  }
  const src = currentModelsDir()
  const dest = path.resolve(String(destDir))
  if (samePath(src, dest)) return { ok: true, oldDir: null }
  const inside = (a, b) => path.resolve(a).toLowerCase().startsWith(path.resolve(b).toLowerCase() + path.sep)
  if (inside(dest, src) || inside(src, dest)) {
    return { ok: false, error: 'Pick a folder that is not inside the current one (or the other way round).' }
  }
  moving = true
  try {
    await fs.mkdir(dest, { recursive: true })
    if (copy) {
      const files = await listFiles(src)
      const total = files.reduce((n, f) => n + f.size, 0)
      const free = await freeDiskGb(dest)
      if (free !== null && free * 1024 ** 3 < total + 1024 ** 3) {
        return { ok: false, error: `Not enough space: needs ${(total / 1e9).toFixed(1)} GB, ${free} GB free.` }
      }
      let completed = 0
      let lastEmit = 0
      for (const f of files) {
        const target = path.join(dest, f.rel)
        const existing = await fs.stat(target).catch(() => null)
        if (!existing || existing.size !== f.size) {
          await fs.mkdir(path.dirname(target), { recursive: true })
          await fs.copyFile(path.join(src, f.rel), target + '.copying')
          await fs.rename(target + '.copying', target)
        }
        completed += f.size
        if (Date.now() - lastEmit > 250) {
          lastEmit = Date.now()
          send('move:progress', { completed, total })
        }
      }
      send('move:progress', { completed: total, total })
    }
    settings.modelsDir = dest
    await writeJson(SETTINGS_FILE, settings)
    await writeUninstallHint()
    if (['ready', 'starting'].includes(engine.getStatus().state)) await engine.restart()
    await comfy.stop() // starts again on next use, with the new folder
    // Never offer to delete the folder a separately installed Ollama uses.
    return { ok: true, oldDir: copy && !samePath(src, systemModelsDir()) ? src : null }
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  } finally {
    moving = false
  }
})

// Delete an old models folder after a move. Refuses the folder in use and the shared system folder.
ipcMain.handle('models:deleteFolder', async (_e, dir) => {
  const d = path.resolve(String(dir))
  if (samePath(d, currentModelsDir()) || samePath(d, systemModelsDir())) return { ok: false, error: 'That folder is in use.' }
  const looksLikeModels = await fs
    .stat(path.join(d, 'blobs'))
    .then((s) => s.isDirectory())
    .catch(() => false)
  if (!looksLikeModels) return { ok: false, error: "That doesn't look like a models folder." }
  await fs.rm(d, { recursive: true, force: true })
  return { ok: true }
})
ipcMain.handle('pull:status', () => ({ jobs: allJobs(), pending: settings.pendingPulls || [] }))

// ---------- Image & video (ComfyUI) ----------

// Image/video/voice models that are fully on disk (catalog model names).
share('comfy:found', () => localModels.scan())
share('comfy:installed', () => dl.installedFileModels(currentModelsDir(), CATALOG))
share('comfy:status', () => comfy.getStatus())
ipcMain.handle('comfy:openLog', () => shell.openPath(comfy.logFile))

// Free the GPU for ComfyUI: unload whatever Ollama has loaded.
async function unloadOllamaModels() {
  try {
    const { models = [] } = await (await fetch(`${OLLAMA_URL}/api/ps`)).json()
    await Promise.all(
      models.map((m) =>
        fetch(`${OLLAMA_URL}/api/generate`, { method: 'POST', body: JSON.stringify({ model: m.name, keep_alive: 0 }) })
      )
    )
  } catch {}
}

let mediaBusy = false
// req: { jobId, modelId (catalog id), prompt, aspect, seconds }
share('media:generate', async (req) => {
  const entry = localModels.isFound(req?.modelId)
    ? (await localModels.scan()).models.find((m) => m.id === req.modelId)
    : CATALOG.models.find((m) => m.comfy && m.id === req?.modelId)
  if (!entry) return { ok: false, error: 'Unknown image/video model.' }
  if (!dl.entryReady(currentModelsDir(), entry)) {
    return { ok: false, error: `${entry.name} is not downloaded yet. Get it in Settings → Models.` }
  }
  if (mediaBusy) return { ok: false, error: 'Already generating. Wait for it to finish or stop it.' }
  mediaBusy = true
  const progress = (p) => send('media:progress', { jobId: req.jobId, ...p })
  const started = Date.now()
  try {
    await unloadOllamaModels()
    progress({ stage: comfy.getStatus().state === 'ready' ? 'queued' : 'starting' })
    const { workflow, seed } = comfyLib.buildWorkflow(entry, {
      prompt: String(req.prompt || ''),
      aspect: req.aspect,
      seconds: Number(req.seconds) || 3,
    })
    const outputs = await comfy.runWorkflow(workflow, { onProgress: progress })
    await fs.mkdir(settings.imagesDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
    const saved = []
    for (const [i, src] of outputs.entries()) {
      const ext = path.extname(src).toLowerCase()
      const name = `${entry.feature}-${stamp}${outputs.length > 1 ? '-' + (i + 1) : ''}${ext}`
      const dest = path.join(settings.imagesDir, name)
      await fs.copyFile(src, dest)
      await fs.rm(src, { force: true })
      saved.push({ path: dest, type: ['.mp4', '.webm', '.mov', '.mkv'].includes(ext) ? 'video' : 'image' })
    }
    if (!saved.length) return { ok: false, error: 'ComfyUI finished but produced no file.' }
    return { ok: true, files: saved, seed, took: Math.round((Date.now() - started) / 1000) }
  } catch (e) {
    return { ok: false, error: String(e.message || e), log: comfy.getStatus().log }
  } finally {
    mediaBusy = false
  }
})
share('media:stop', () => comfy.interrupt())

// ---------- Voice (sherpa-onnx, CPU) ----------

const voiceTmp = () => path.join(userData, 'voice-tmp')
// The model for a voice feature: the user's pick if it's on disk, else any installed one.
function voiceEntry(feature) {
  const options = CATALOG.models.filter((m) => m.feature === feature && dl.entryReady(currentModelsDir(), m))
  return options.find((m) => m.id === settings.features?.[feature]) || options[0] || null
}

// wav: Uint8Array of a 16 kHz mono 16-bit WAV recorded in the page.
share('voice:transcribe', async (wav) => {
  const entry = voiceEntry('stt')
  if (!entry) return { ok: false, error: 'Speech to text is not downloaded. Get it in Settings → Models.' }
  if (!voiceLib.voiceRuntimeStatus(userData).installed) return { ok: false, error: 'The voice engine is missing. Download the model again.' }
  await fs.mkdir(voiceTmp(), { recursive: true })
  const file = path.join(voiceTmp(), `in-${Date.now()}.wav`)
  try {
    await fs.writeFile(file, Buffer.from(wav))
    const started = Date.now()
    const text = await voiceLib.transcribe(userData, dl.archiveDir(currentModelsDir(), entry), file)
    return { ok: true, text, ms: Date.now() - started }
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  } finally {
    await fs.rm(file, { force: true })
  }
})

// Returns the WAV bytes of `text` (markdown is cleaned up first). opts: { sid, speed }
share('voice:speak', async (text, opts = {}) => {
  const entry = voiceEntry('tts')
  if (!entry) return { ok: false, error: 'Text to speech is not downloaded. Get it in Settings → Models.' }
  const plain = voiceLib.speakableText(text).slice(0, 4000)
  if (!plain) return { ok: false, error: 'Nothing to read.' }
  await fs.mkdir(voiceTmp(), { recursive: true })
  const file = path.join(voiceTmp(), `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`)
  try {
    const started = Date.now()
    await voiceLib.speak(userData, dl.archiveDir(currentModelsDir(), entry), plain, { ...opts, outPath: file })
    return { ok: true, audio: new Uint8Array(await fs.readFile(file)), ms: Date.now() - started }
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  } finally {
    await fs.rm(file, { force: true })
  }
})
share('voice:stop', () => voiceLib.stopAll())

// ---------- Web search (SearXNG on 127.0.0.1 + hidden page windows) ----------

// The chat's two tools. args: { query, recency, kind, read } and a page address. Both return { ok, … } and
// never throw, so the model always gets an answer it can read.
share('web:search', async (args) => {
  try {
    return await webSearch.webSearch(args || {})
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  }
})
share('web:open', async (url) => {
  if (!settings.webSearch) return { ok: false, error: 'Web search is turned off in Settings → Internet.' }
  return webSearch.openPage(url)
})
share('web:status', () => webStatus())

// Download and install the search engine (Settings → Internet, or the first time the globe is turned on).
// Turns search on when it finishes.
let webInstallJob = null
ipcMain.handle('web:install', () => {
  if (!webInstallJob) {
    webInstallJob = (async () => {
      try {
        webInstall = { stage: 'downloading', completed: 0, total: searxLib.searchRuntimeStatus(userData).sizeBytes }
        send('web:status', webStatus())
        let last = 0
        await searxLib.ensureSearchRuntime(userData, {
          onProgress: (p) => {
            webInstall = { ...webInstall, ...p }
            if (Date.now() - last > 250 || p.stage !== 'downloading') {
              last = Date.now()
              send('web:status', webStatus())
            }
          },
        })
        webInstall = null
        await setWebSearch(true)
        return { ok: true }
      } catch (e) {
        webInstall = null
        send('web:status', webStatus())
        return { ok: false, error: String(e.message || e) }
      } finally {
        webInstallJob = null
      }
    })()
  }
  return webInstallJob
})

async function setWebSearch(on) {
  settings.webSearch = !!on
  await writeJson(SETTINGS_FILE, settings)
  if (on && searxLib.searchRuntimeStatus(userData).installed) searx.start()
  else await searx.stop()
  send('web:status', webStatus())
}
ipcMain.handle('web:setEnabled', async (_e, on) => {
  if (on && !searxLib.searchRuntimeStatus(userData).installed) return { ok: false, error: 'Install the search engine first.' }
  await setWebSearch(on)
  return { ok: true }
})
// Engines the user switched off. SearXNG reads its engine list at start, so it restarts.
ipcMain.handle('web:setEngines', async (_e, off) => {
  const names = new Set(searxLib.ENGINES.map((x) => x.name))
  settings.searchEnginesOff = (Array.isArray(off) ? off : []).map(String).filter((n) => names.has(n))
  await writeJson(SETTINGS_FILE, settings)
  if (settings.webSearch && searx.getStatus().state !== 'stopped') await searx.restart()
  send('web:status', webStatus())
  return webStatus()
})
ipcMain.handle('web:restart', () => (settings.webSearch ? searx.restart() : null))
ipcMain.handle('web:openLog', () => shell.openPath(searx.logFile))
// Remove the search engine (frees the space). Search turns off.
ipcMain.handle('web:remove', async () => {
  settings.webSearch = false
  await writeJson(SETTINGS_FILE, settings)
  await searx.stop()
  await searxLib.removeSearchRuntime(userData)
  send('web:status', webStatus())
  return { ok: true }
})
// Before a chat model loads: make ComfyUI give the VRAM back.
share('media:free', () => comfy.free())

const mediaRoots = () => [settings.imagesDir, ...(settings.pastImagesDirs || [])].filter(Boolean)
const inMediaRoot = (p) => {
  const full = path.resolve(p).toLowerCase()
  return mediaRoots().some((r) => full.startsWith(path.resolve(r).toLowerCase() + path.sep))
}
share('media:toGif', async (videoPath) => {
  if (!inMediaRoot(String(videoPath))) return { ok: false, error: 'Not a generated video.' }
  try {
    const gif = String(videoPath).replace(/\.[^.\\/]+$/, '') + '.gif'
    await comfy.toGif(String(videoPath), gif)
    return { ok: true, path: gif }
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  }
})
ipcMain.handle('media:show', (_e, p) => {
  if (inMediaRoot(String(p))) shell.showItemInFolder(String(p))
})
ipcMain.handle('media:open', (_e, p) => {
  if (inMediaRoot(String(p))) shell.openPath(String(p))
})

// ---------- Working folders (electron/workspace.cjs, files-plan.md steps 4–5) ----------
// Which folder each project (or chat outside a project, by its id) works in lives in settings.json, set only from this PC's folder picker.
const workspaces = createWorkspaces({
  getMap: () => settings.workspaces || {},
  setMap: async (m) => {
    settings.workspaces = m
    await writeJson(SETTINGS_FILE, settings)
  },
  protect: () => [settings.chatsDir, settings.filesDir, settings.imagesDir, settings.modelsDir, app.getPath('userData')],
})
const wsCall = (fn) => async (...args) => {
  try {
    return await fn(...args)
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  }
}
share('workspace:get', (projectId) => ({ dir: workspaces.dirOf(projectId) }))
share('workspace:list', wsCall((id, rel) => workspaces.list(id, rel)))
share('workspace:read', wsCall((id, rel, range) => workspaces.read(id, rel, range || {})))
share('workspace:write', wsCall((id, rel, content) => workspaces.write(id, rel, content)))
share('workspace:edit', wsCall((id, rel, oldText, newText) => workspaces.edit(id, rel, oldText, newText)))
share('workspace:mkdir', wsCall((id, rel) => workspaces.mkdir(id, rel)))
share('workspace:delete', wsCall((id, rel) => workspaces.remove(id, rel)))
share('workspace:undo', wsCall((id, ids) => workspaces.undo(id, ids)))
share('workspace:run', wsCall((id, command, opts = {}) =>
  workspaces.run(id, command, { ...opts, onOutput: (text) => send('workspace:output', { jobId: opts.jobId, text }) })
))
share('workspace:stop', (jobId) => workspaces.stop(jobId))
// PC only: picking or creating the folder.
ipcMain.handle('workspace:choose', async (e, projectId, projectName) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: `Working folder for "${projectName || 'project'}"`,
    defaultPath: path.join(app.getPath('documents'), 'Unix', 'Projects'),
    properties: ['openDirectory', 'createDirectory'],
  })
  if (r.canceled) return { ok: false, canceled: true }
  return workspaces.setFolder(projectId, r.filePaths[0])
})
ipcMain.handle('workspace:create', async (_e, projectId, projectName) => {
  const name = String(projectName || 'Project').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 80) || 'Project'
  let dir = path.join(app.getPath('documents'), 'Unix', 'Projects', name)
  for (let k = 2; require('node:fs').existsSync(dir) && (workspaces.inAny(dir) || (await fs.readdir(dir)).length); k++) dir = path.join(app.getPath('documents'), 'Unix', 'Projects', `${name} ${k}`)
  return workspaces.setFolder(projectId, dir)
})
ipcMain.handle('workspace:clear', (_e, projectId) => workspaces.clearFolder(projectId))
ipcMain.handle('workspace:open', (_e, projectId) => {
  const d = workspaces.dirOf(projectId)
  if (d) shell.openPath(d)
})

// ---------- Attachments and finished files (electron/files.cjs, files-plan.md) ----------
const attachments = createFiles({
  getDir: () => settings.filesDir,
  getPastDirs: () => settings.pastFilesDirs || [],
  getWorkspace: async (projectId) => workspaces.dirOf(projectId),
  recordCreate: (projectId, full) => workspaces.recordCreate(projectId, full),
})
// Files the page may open, show, preview and save copies of.
const fileAllowed = (p) => !!p && (attachments.inFiles(p) || inMediaRoot(p) || workspaces.inAny(p))
share('files:save', (req) => attachments.save(req || {}))
share('files:saveOutput', (req) => attachments.saveOutput(req || {}))
share('files:remove', (paths) => attachments.remove(paths))
ipcMain.handle('files:open', (_e, p) => {
  if (fileAllowed(String(p))) shell.openPath(String(p))
})
ipcMain.handle('files:show', (_e, p) => {
  if (fileAllowed(String(p))) shell.showItemInFolder(String(p))
})
// Download on the PC: "Save a copy" to a folder the user picks (Downloads by default).
ipcMain.handle('files:saveAs', async (e, p, name) => {
  p = String(p)
  if (!fileAllowed(p)) return { ok: false, error: 'Not a Unix file.' }
  const base = path.basename(String(name || p)).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Save a copy',
    defaultPath: path.join(app.getPath('downloads'), base),
  })
  if (r.canceled || !r.filePath) return { ok: false, canceled: true }
  await fs.copyFile(p, r.filePath)
  return { ok: true, path: r.filePath }
})

// PDFs from HTML (finished files): printed by Chromium in a hidden window that can't run scripts or load anything
// from the internet, so they look the same whether the request came from this PC or a phone.
let pdfSession = null
async function htmlToPdf(html) {
  if (!pdfSession) {
    pdfSession = session.fromPartition('unix-pdf')
    pdfSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|data|blob|devtools|chrome):/i.test(d.url) }))
  }
  const tmp = path.join(app.getPath('temp'), `unix-print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`)
  await fs.writeFile(tmp, String(html), 'utf8')
  const win = new BrowserWindow({ show: false, width: 816, height: 1056, webPreferences: { javascript: false, sandbox: true, session: pdfSession } })
  try {
    await win.loadFile(tmp)
    const footer = `<div style="font-size:8px;width:100%;text-align:center;color:#888;font-family:Segoe UI,Arial"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`
    return await win.webContents.printToPDF({
      pageSize: 'Letter',
      printBackground: true,
      margins: { top: 0.7, bottom: 0.75, left: 0.8, right: 0.8 },
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: footer,
      generateDocumentOutline: true,
    })
  } finally {
    win.destroy()
    fs.rm(tmp, { force: true }).catch(() => {})
  }
}
share('files:makePdf', async ({ name, html, projectId } = {}) => {
  try {
    const pdf = await htmlToPdf(html)
    return attachments.saveOutput({ name, bytes: new Uint8Array(pdf), projectId })
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  }
})

ipcMain.handle('app:about', async () => ({
  version: app.getVersion(),
  licenses: [
    {
      name: 'Ollama',
      url: 'https://github.com/ollama/ollama',
      text: await fs.readFile(path.join(__dirname, 'licenses', 'ollama-LICENSE.txt'), 'utf8').catch(() => 'MIT License'),
    },
    {
      name: 'SearXNG (web search, downloaded when search is turned on)',
      url: 'https://github.com/searxng/searxng',
      text: 'GNU Affero General Public License v3.0. Unix downloads SearXNG unmodified from its GitHub repository and runs it only on this PC. Full text: https://github.com/searxng/searxng/blob/master/LICENSE',
    },
    {
      name: 'Readability (reading web pages for search)',
      url: 'https://github.com/mozilla/readability',
      text: await fs
        .readFile(path.join(path.dirname(require.resolve('@mozilla/readability/package.json')), 'LICENSE.md'), 'utf8')
        .catch(() => 'Apache License 2.0'),
    },
  ],
}))

// ---------- Updates (Settings → About; only when the user clicks) ----------

const updater = createUpdater({ onStatus: (s) => send('update:status', s) })
// Where releases are published. The installed app has no "build" section in its package.json (electron-builder
// removes it), so read resources/app-update.yml, which electron-builder writes for the updater.
const PUBLISH = (() => {
  try {
    const yml = require('node:fs').readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8')
    const get = (k) => yml.match(new RegExp(`^${k}:\\s*['"]?([^'"\\r\\n]+)`, 'm'))?.[1].trim()
    if (get('owner') && get('repo')) return { owner: get('owner'), repo: get('repo') }
  } catch {}
  try {
    const p = require('../package.json').build.publish
    return Array.isArray(p) ? p[0] : p
  } catch {
    return null
  }
})()
// Shared with a phone in Mobile mode too, so Unix can be updated from anywhere: Mobile mode is saved as on and
// comes back after the restart, at the same address, and the phone's page reconnects by itself.
share('update:status', () => updater.getStatus())
share('update:check', () => updater.check())
share('update:download', () => updater.download())
share('update:install', () => updater.install())
// open: false (from a phone) only returns the address, so the phone opens it instead of the PC.
share('update:releasesPage', (open = true) => {
  if (!PUBLISH?.owner || !PUBLISH?.repo) return null
  const url = `https://github.com/${PUBLISH.owner}/${PUBLISH.repo}/releases`
  if (open) shell.openExternal(url)
  return url
})

// Theme (Settings → Appearance): light/dark title bar and window background to match the page.
ipcMain.handle('app:setTheme', (_e, t) => {
  nativeTheme.themeSource = t?.dark === false ? 'light' : 'dark'
  if (mainWindow && !mainWindow.isDestroyed() && /^#[0-9a-f]{6}$/i.test(t?.background || '')) {
    mainWindow.setBackgroundColor(t.background)
  }
})

ipcMain.handle('engine:status', () => engine.getStatus())
ipcMain.handle('engine:restart', () => engine.restart())
ipcMain.handle('engine:openLog', () => shell.openPath(engine.logFile))

ipcMain.handle('folder:open', (_e, dir) => shell.openPath(dir))

// Chats and projects live in the chats folder on this PC. The PC window reaches them over IPC, and a phone or
// Mac in Mobile mode through the gateway (electron/gateway.cjs), so every device sees the same chats.
const chatStore = {
  listChats: () => chatFiles.list(),
  getChat: (id) => chatFiles.get(id),
  saveChat: (chat) => chatFiles.save(chat),
  // A copy goes to Backup chats first (electron/backups.cjs), with its attached files; then the chat and the
  // copies Unix kept of its files are deleted. If the backup can't be made, nothing is deleted.
  async deleteChat(id) {
    await chatFiles.remove(id, async (chat, locked) => {
      await backups.save(chat, locked)
      await attachments.remove(backups.attachmentsOf(chat))
    })
    // Its working folder and the files in it stay; only the link to it goes.
    if (settings.workspaces?.[String(id)]) await workspaces.clearFolder(id)
  },
  listProjects: () => readJson(projectsFile(), []),
  saveProjects: (projects) => writeJson(projectsFile(), Array.isArray(projects) ? projects : []),
  listFolders: () => chatFiles.listFolders(),
  // A folder that got or lost its password: its chats and their backups move to the right side.
  async saveFolders(folders) {
    await chatFiles.saveFolders(folders)
    await backups.sort(chatFiles.lockState)
  },
}
ipcMain.handle('chats:list', () => chatStore.listChats())
ipcMain.handle('chats:get', (_e, id) => chatStore.getChat(id))
const andTell = (change, fn) => async (_e, arg) => {
  await fn(arg)
  chatsChanged(change(arg), 'pc')
}
ipcMain.handle('chats:save', andTell((chat) => ({ kind: 'chat', id: chat.id }), (chat) => chatStore.saveChat(chat)))
ipcMain.handle('chats:delete', andTell((id) => ({ kind: 'chat', id }), (id) => chatStore.deleteChat(id)))
ipcMain.handle('projects:list', () => chatStore.listProjects())
ipcMain.handle('projects:save', andTell(() => ({ kind: 'projects' }), (projects) => chatStore.saveProjects(projects)))
ipcMain.handle('folders:list', () => chatStore.listFolders())
ipcMain.handle('folders:save', andTell(() => ({ kind: 'folders' }), (folders) => chatStore.saveFolders(folders)))
const backups = createBackups({ getChatsDir: () => settings.chatsDir, inFilesFolder: (p) => attachments.inFiles(p) })
ipcMain.handle('backups:list', async () => ({ dir: backups.dir(), backups: await backups.list() }))
ipcMain.handle('backups:delete', (_e, ids) => backups.remove(ids))
ipcMain.handle('backups:restore', (_e, id) => backups.restore(id, chatFiles))

// Phones and Macs can use Unix whenever it's open (once setup is done). Without Tailscale nothing is served.
function startMobile() {
  if (!DEV_NOT_WINDOWS) gateway.setEnabled(true)
}

function createWindow() {
  const win = (mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 500,
    backgroundColor: '#1a1c21',
    title: 'Unix',
    icon: APP_ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      additionalArguments: [`--unix-ollama-url=${OLLAMA_URL}`],
    },
  }))
  // A reloaded window forgets its replies, so its places in the line go too.
  win.webContents.on('did-navigate', () => gpuQueue.dropLocal())
  // Links in chat replies open in the normal browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  // `npm run app:dev` passes --dev to use the live Vite server (hot reload).
  if (!app.isPackaged && process.argv.includes('--dev')) win.loadURL('http://127.0.0.1:5173')
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

app.whenReady().then(async () => {
  await loadSettings()
  await sortChats().catch(() => {}) // versions before 0.9.7 kept locked chats with the others
  // The packaged page is file://, so let it read the local Ollama API's responses.
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: [`${OLLAMA_URL}/*`] },
    (details, cb) => {
      const h = details.responseHeaders || {}
      for (const k of Object.keys(h)) if (k.toLowerCase() === 'access-control-allow-origin') delete h[k]
      h['Access-Control-Allow-Origin'] = ['*']
      cb({ responseHeaders: h })
    }
  )
  // unix-media://file/?path=<file>: generated images/videos, theme GIFs and attachments, only from those folders.
  protocol.handle('unix-media', async (req) => {
    const p = new URL(req.url).searchParams.get('path') || ''
    if (!p || !(inThemeGifs(p) || fileAllowed(p))) return new Response('Not found', { status: 404 })
    // The page reads attachments with fetch() (src/attachments.js); it's file://, so allow it like the Ollama API.
    const r = await net.fetch(pathToFileURL(p).toString(), { headers: req.headers })
    const headers = new Headers(r.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers })
  })
  createWindow()
  // The window shows "Starting engine…" until it's ready. Before setup is done, setup starts it
  // (after downloading Ollama and choosing the models folder).
  if (settings.setupDone) engine.start()
  if (settings.webSearch && searxLib.searchRuntimeStatus(userData).installed) searx.start()
  if (settings.setupDone) startMobile()
  else gateway.cleanupStale()
})

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
})

// Closing the window quits the app completely: no tray icon, nothing left in the background.
app.on('window-all-closed', () => app.quit())

// Stop Ollama (and the runners holding VRAM) before the app exits.
let shutdownDone = false
app.on('before-quit', (e) => {
  if (shutdownDone) return
  e.preventDefault()
  voiceLib.stopAll()
  workspaces.stopAll()
  Promise.all([engine.stop(), comfy.stop(), searx.stop(), gateway.stop()])
    .catch(() => {})
    .finally(() => {
      shutdownDone = true
      app.quit()
    })
})
// Safety net if the process exits without going through before-quit.
process.on('exit', () => {
  voiceLib.stopAll()
  gateway.killSync()
  engine.killSync()
  comfy.killSync()
  searx.killSync()
})
