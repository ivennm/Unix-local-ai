// Narrow bridge between the page and the Electron main process.
const { contextBridge, ipcRenderer } = require('electron')

// main.cjs passes the private Ollama URL as a command-line switch.
const urlArg = process.argv.find((a) => a.startsWith('--unix-ollama-url='))

contextBridge.exposeInMainWorld('unixAPI', {
  ollamaUrl: urlArg ? urlArg.slice('--unix-ollama-url='.length) : 'http://127.0.0.1:11435',
  // Setup (first run)
  getAbout: () => ipcRenderer.invoke('app:about'),
  setTheme: (t) => ipcRenderer.invoke('app:setTheme', t),
  // Updates
  updateStatus: () => ipcRenderer.invoke('update:status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openReleasesPage: () => ipcRenderer.invoke('update:releasesPage'),
  onUpdateStatus: (cb) => {
    const handler = (_e, s) => cb(s)
    ipcRenderer.on('update:status', handler)
    return () => ipcRenderer.removeListener('update:status', handler)
  },
  // Voice (sherpa-onnx)
  transcribe: (wav) => ipcRenderer.invoke('voice:transcribe', wav),
  speak: (text, opts) => ipcRenderer.invoke('voice:speak', text, opts),
  stopVoice: () => ipcRenderer.invoke('voice:stop'),
  // Image & video (ComfyUI)
  comfyInstalled: () => ipcRenderer.invoke('comfy:installed'),
  comfyFound: () => ipcRenderer.invoke('comfy:found'),
  comfyStatus: () => ipcRenderer.invoke('comfy:status'),
  openComfyLog: () => ipcRenderer.invoke('comfy:openLog'),
  onComfyStatus: (cb) => {
    const handler = (_e, s) => cb(s)
    ipcRenderer.on('comfy:status', handler)
    return () => ipcRenderer.removeListener('comfy:status', handler)
  },
  generateMedia: (req) => ipcRenderer.invoke('media:generate', req),
  stopMedia: () => ipcRenderer.invoke('media:stop'),
  freeMedia: () => ipcRenderer.invoke('media:free'),
  mediaToGif: (p) => ipcRenderer.invoke('media:toGif', p),
  showMedia: (p) => ipcRenderer.invoke('media:show', p),
  openMedia: (p) => ipcRenderer.invoke('media:open', p),
  // Web search (electron/searxng.cjs + electron/search.cjs)
  webSearch: (args) => ipcRenderer.invoke('web:search', args),
  webOpen: (url) => ipcRenderer.invoke('web:open', url),
  webStatus: () => ipcRenderer.invoke('web:status'),
  webInstall: () => ipcRenderer.invoke('web:install'),
  webSetEnabled: (on) => ipcRenderer.invoke('web:setEnabled', !!on),
  webSetEngines: (off) => ipcRenderer.invoke('web:setEngines', off),
  webRestart: () => ipcRenderer.invoke('web:restart'),
  webOpenLog: () => ipcRenderer.invoke('web:openLog'),
  webRemove: () => ipcRenderer.invoke('web:remove'),
  onWebStatus: (cb) => {
    const handler = (_e, s) => cb(s)
    ipcRenderer.on('web:status', handler)
    return () => ipcRenderer.removeListener('web:status', handler)
  },
  // Attachments (electron/files.cjs)
  saveFile: (req) => ipcRenderer.invoke('files:save', req),
  removeFiles: (paths) => ipcRenderer.invoke('files:remove', paths),
  openFile: (p) => ipcRenderer.invoke('files:open', p),
  showFile: (p) => ipcRenderer.invoke('files:show', p),
  setFilesDir: (dir) => ipcRenderer.invoke('settings:setFilesDir', dir),
  // Finished files and downloads (files-plan.md, step 3)
  saveOutput: (req) => ipcRenderer.invoke('files:saveOutput', req),
  makePdf: (req) => ipcRenderer.invoke('files:makePdf', req),
  saveFileAs: (p, name) => ipcRenderer.invoke('files:saveAs', p, name),
  // Working folders (electron/workspace.cjs)
  workspace: (name, ...args) =>
    ['get', 'list', 'read', 'write', 'edit', 'mkdir', 'delete', 'undo', 'run', 'stop', 'choose', 'create', 'clear', 'open'].includes(name)
      ? ipcRenderer.invoke(`workspace:${name}`, ...args)
      : Promise.resolve({ ok: false, error: 'Unknown workspace call.' }),
  onWorkspaceOutput: (cb) => {
    const handler = (_e, d) => cb(d)
    ipcRenderer.on('workspace:output', handler)
    return () => ipcRenderer.removeListener('workspace:output', handler)
  },
  // Theme GIFs (theme-gifs/<theme>/{inchat,outchat})
  initThemeGifs: (ids) => ipcRenderer.invoke('themeGifs:init', ids),
  listThemeGifs: (id) => ipcRenderer.invoke('themeGifs:list', id),
  openThemeGifs: (id) => ipcRenderer.invoke('themeGifs:open', id),
  onMediaProgress: (cb) => {
    const handler = (_e, p) => cb(p)
    ipcRenderer.on('media:progress', handler)
    return () => ipcRenderer.removeListener('media:progress', handler)
  },
  getSetupInfo: () => ipcRenderer.invoke('setup:info'),
  modelsOnDisk: (dir) => ipcRenderer.invoke('models:onDisk', dir),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  runtimeStatus: () => ipcRenderer.invoke('runtime:status'),
  ensureRuntime: () => ipcRenderer.invoke('runtime:ensure'),
  onRuntimeProgress: (cb) => {
    const handler = (_e, p) => cb(p)
    ipcRenderer.on('runtime:progress', handler)
    return () => ipcRenderer.removeListener('runtime:progress', handler)
  },
  startEngine: () => ipcRenderer.invoke('engine:start'),
  // Model downloads
  pullModels: (models) => ipcRenderer.invoke('pull:start', models),
  cancelPull: (model) => ipcRenderer.invoke('pull:cancel', model),
  pullStatus: () => ipcRenderer.invoke('pull:status'),
  forgetPull: (model) => ipcRenderer.invoke('pull:forget', model),
  // Settings → Models
  modelsInfo: () => ipcRenderer.invoke('models:info'),
  deleteModel: (model) => ipcRenderer.invoke('models:delete', model),
  moveModels: (dir, copy) => ipcRenderer.invoke('models:move', dir, !!copy),
  deleteModelsFolder: (dir) => ipcRenderer.invoke('models:deleteFolder', dir),
  onMoveProgress: (cb) => {
    const handler = (_e, p) => cb(p)
    ipcRenderer.on('move:progress', handler)
    return () => ipcRenderer.removeListener('move:progress', handler)
  },
  onPullProgress: (cb) => {
    const handler = (_e, jobs) => cb(jobs)
    ipcRenderer.on('pull:progress', handler)
    return () => ipcRenderer.removeListener('pull:progress', handler)
  },
  scanHardware: (force) => ipcRenderer.invoke('hardware:scan', !!force),
  freeDiskGb: (dir) => ipcRenderer.invoke('disk:free', dir),
  getEngineStatus: () => ipcRenderer.invoke('engine:status'),
  restartEngine: () => ipcRenderer.invoke('engine:restart'),
  openEngineLog: () => ipcRenderer.invoke('engine:openLog'),
  // Returns an unsubscribe function.
  onEngineStatus: (cb) => {
    const handler = (_e, status) => cb(status)
    ipcRenderer.on('engine:status', handler)
    return () => ipcRenderer.removeListener('engine:status', handler)
  },
  getSettings: () => ipcRenderer.invoke('settings:get'),
  // Mobile mode gateway (electron/gateway.cjs)
  // The line for the graphics card (electron/gpuQueue.cjs)
  queue: (name, req) =>
    ['join', 'start', 'beat', 'leave', 'bye', 'snapshot'].includes(name)
      ? ipcRenderer.invoke(`queue:${name}`, req || {})
      : Promise.resolve({ ok: false, error: 'Unknown queue call.' }),
  onQueue: (cb) => {
    const handler = (_e, s) => cb(s)
    ipcRenderer.on('queue:update', handler)
    return () => ipcRenderer.removeListener('queue:update', handler)
  },
  // Chats changed on another device
  getChat: (id) => ipcRenderer.invoke('chats:get', id),
  onChatsChanged: (cb) => {
    const handler = (_e, c) => cb(c)
    ipcRenderer.on('chats:changed', handler)
    return () => ipcRenderer.removeListener('chats:changed', handler)
  },
  mobileStatus: () => ipcRenderer.invoke('mobile:status'),
  retryMobile: () => ipcRenderer.invoke('mobile:retry'),
  onMobileStatus: (cb) => {
    const handler = (_e, s) => cb(s)
    ipcRenderer.on('mobile:status', handler)
    return () => ipcRenderer.removeListener('mobile:status', handler)
  },
  pickFolder: (title) => ipcRenderer.invoke('dialog:pickFolder', title),
  setChatsDir: (dir) => ipcRenderer.invoke('settings:setChatsDir', dir),
  setImagesDir: (dir) => ipcRenderer.invoke('settings:setImagesDir', dir),
  openFolder: (dir) => ipcRenderer.invoke('folder:open', dir),
  listChats: () => ipcRenderer.invoke('chats:list'),
  saveChat: (chat) => ipcRenderer.invoke('chats:save', chat),
  deleteChat: (id) => ipcRenderer.invoke('chats:delete', id),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  saveProjects: (projects) => ipcRenderer.invoke('projects:save', projects),
  listFolders: () => ipcRenderer.invoke('folders:list'),
  listBackups: () => ipcRenderer.invoke('backups:list'),
  deleteBackups: (ids) => ipcRenderer.invoke('backups:delete', ids),
  restoreBackup: (id) => ipcRenderer.invoke('backups:restore', id),
  saveFolders: (folders) => ipcRenderer.invoke('folders:save', folders),
})
