import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  listModels,
  listLoaded,
  unloadModel,
  preloadModel,
  streamChat,
  getEngineStatus,
  onEngineStatus,
  restartEngine,
  openEngineLog,
  scanHardware,
  getPullStatus,
  onPullProgress,
  getComfyInstalled,
  getComfyFound,
  getComfyStatus,
  onComfyStatus,
  generateMedia,
  stopMedia,
  freeMedia,
  onMediaProgress,
  askReactionGif,
  updateSettings,
  getWebStatus,
  onWebStatus,
  workspace,
  modelCanSee,
} from './ollama.js'
import { webInstructions, createWebToolset, chatWithWebSimple, withSources } from './webTools.js'
import { chatWithTools, NoToolsError } from './agent.js'
import { withAttachments, fileInstructions, createFileToolset } from './attachments.js'
import { createDocToolset, docInstructions } from './makeFiles.js'
import { createWorkspaceToolset, workspaceInstructions } from './workspaceTools.js'
import ChatFolder from './ChatFolder.jsx'
import FilePreview from './FilePreview.jsx'
import { WebIntro } from './WebSearch.jsx'
import { THEMES } from './themes.js'
import { useTheme, useGifPrefs, useThemeGifs, initThemeGifs, chooseReaction, gifRef } from './themeGifs.js'
import { OutchatGif, GreetingGif } from './GifViews.jsx'
import { HomeArt } from './ThemeArt.jsx'
import { featureStates, modelSettings } from './modelState.js'
import { speak } from './speech.js'
import {
  loadChats,
  saveChat,
  deleteChat,
  loadProjects,
  saveProjects,
  loadFolders,
  saveFolders,
  newId,
  titleFrom,
  getSettings,
  isDesktop,
  isRemote,
} from './storage.js'
import Setup from './Setup.jsx'
import Sidebar from './Sidebar.jsx'
import FolderPassword from './FolderPassword.jsx'
import { hashPassword, checkPassword } from './folderLock.js'
import Composer, { shortName } from './Composer.jsx'
import ChatView from './ChatView.jsx'
import SearchModal from './SearchModal.jsx'
import { ProjectsPage, ProjectPage } from './Projects.jsx'
import Settings from './Settings.jsx'
import { FolderIcon, SidebarIcon } from './Icons.jsx'
import { useNarrow, useVisibleViewport, PullToRefresh } from './PhoneLayout.jsx'
import { MobileModeLock } from './MobileMode.jsx'

const DEFAULT_CTX = 8192
const load = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? d
  } catch {
    return d
  }
}
const remember = (k, v) => localStorage.setItem(k, JSON.stringify(v))

function greeting() {
  const h = new Date().getHours()
  // Same hours as the theme GIFs' time of day (period() in src/themeGifs.js): evening starts at 5 pm.
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export default function App() {
  const [installed, setInstalled] = useState([])
  const [modelsLoaded, setModelsLoaded] = useState(false)
  const [hw, setHw] = useState(null)
  const [appSettings, setAppSettings] = useState(null)
  const [pulls, setPulls] = useState({ jobs: {}, pending: [] })
  const [model, setModel] = useState(() => load('unix.model', null))
  // Which feature the model was picked for: Coding and General chat can share one model, and each
  // has its own instructions. null = whichever feature uses the model first (e.g. "Other installed models").
  const [featureId, setFeatureId] = useState(() => load('unix.feature', null))
  const [chats, setChats] = useState({}) // id -> chat
  const [projects, setProjects] = useState([])
  // Sidebar folders, and which password folders are unlocked in this session (forgotten when Unix closes).
  const [folders, setFolders] = useState([])
  const [unlockedFolders, setUnlockedFolders] = useState(() => new Set())
  const [folderDialog, setFolderDialog] = useState(null) // { mode, id, then }
  const [view, setView] = useState({ name: 'home' })
  const [draftProject, setDraftProject] = useState(null)
  // The id the next chat from the start page will get, so a working folder can be picked before the first message.
  // Remembered, so a folder picked but not used yet is still there after a restart.
  const [draftChatId, setDraftChatId] = useState(() => load('unix.draftChat', null) || newId())
  useEffect(() => remember('unix.draftChat', draftChatId), [draftChatId])
  const [status, setStatus] = useState('idle') // idle | loading | generating
  const [loadingInfo, setLoadingInfo] = useState(null) // { title, detail } while a model loads (full-window overlay)
  const [genChatId, setGenChatId] = useState(null)
  // The first reply after the app opens also loads the model into VRAM, so it's slower: say so until text arrives.
  const firstReplyRef = useRef(true)
  const [warming, setWarming] = useState(false)
  const [error, setError] = useState('')
  // The preview panel (src/FilePreview.jsx): the file shown beside the chat, or null.
  const [preview, setPreview] = useState(null)
  // A question for the user while a reply works in the working folder (run this command? delete this file?).
  const approvalRef = useRef(null) // { resolve }
  const [gpu, setGpu] = useState(null)
  const [engine, setEngine] = useState({ state: 'starting' })
  const [searchOpen, setSearchOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => load('unix.sidebar', false))
  const [name, setName] = useState(() => load('unix.name', ''))
  const [comfyInstalled, setComfyInstalled] = useState([]) // image/video catalog models with all files present
  const [comfyFound, setComfyFound] = useState({ models: [], unknown: [] }) // image/video files the user added to the models folder
  const [comfyStatus, setComfyStatus] = useState({ state: 'stopped' })
  const [mediaProgress, setMediaProgress] = useState(null) // { jobId, stage, value, max }
  const [mediaOpts, setMediaOpts] = useState(() =>
    load('unix.mediaOpts', { image: { aspect: 'square' }, video: { aspect: 'wide', seconds: 3 } })
  )
  const mediaJobRef = useRef(null)
  // Voice settings (Settings → Voice): Kokoro speaker id, speed, read replies automatically.
  const [voicePrefs, setVoicePrefs] = useState(() => load('unix.voice', { sid: 3, speed: 1, autoRead: false }))
  // Mobile mode (src/MobileMode.jsx). Desktop: saved in the app's settings.json so it's back on after a
  // restart (and the main process can serve phones). Browser preview: localStorage.
  const [browserMobile, setBrowserMobile] = useState(() => load('unix.mobileMode', false))
  // The phone's own copy (isRemote) is never locked: it's the device Mobile mode serves.
  const mobileMode = isRemote ? false : isDesktop ? !!appSettings?.mobileMode : browserMobile
  // Mobile mode on: New chat, Search and opening a chat show a short notice instead (the lock card stays).
  const mobileRef = useRef(mobileMode)
  mobileRef.current = mobileMode
  const [mobileNotice, setMobileNotice] = useState(false)
  const noticeTimer = useRef(null)
  const showMobileNotice = () => {
    setMobileNotice(true)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setMobileNotice(false), 2800)
  }
  const unlessMobile =
    (fn) =>
    (...args) =>
      mobileRef.current
        ? // From Settings, go back to the Mobile mode screen (it has the QR code); elsewhere just say why nothing opens.
          view.name === 'settings'
          ? setView({ name: 'home' })
          : showMobileNotice()
        : fn(...args)
  useEffect(() => {
    if (!mobileMode) setMobileNotice(false)
  }, [mobileMode])
  // Web search (the globe): on/off is saved with each chat; a new chat starts the way the last one was set.
  // webStatus comes from the PC: { enabled, installed, engine, engines, install } (null outside the app).
  const [webStatus, setWebStatus] = useState(null)
  const [draftWeb, setDraftWeb] = useState(() => load('unix.web', false))
  const [webIntro, setWebIntro] = useState(false)
  useEffect(() => {
    getWebStatus().then((s) => s && s.ok !== false && setWebStatus(s))
    return onWebStatus(setWebStatus)
  }, [])
  const webReady = !!(webStatus?.enabled && webStatus?.installed)
  const abortRef = useRef(null)
  const chatsRef = useRef(chats)
  chatsRef.current = chats
  const viewRef = useRef(null)
  viewRef.current = view
  const projectsRef = useRef(projects)
  projectsRef.current = projects
  // Theme GIFs (theme-gifs/<theme>/{inchat,outchat}): folders made for every theme on start.
  const theme = useTheme()
  const gifPrefs = useGifPrefs()
  const [gifsInit, setGifsInit] = useState(0)
  const themeGifs = useThemeGifs(theme, gifsInit)
  const reactionRef = useRef(null)
  reactionRef.current = { theme, gifs: themeGifs.inchat, on: gifPrefs.inchat }
  useEffect(() => {
    Promise.resolve(initThemeGifs(THEMES.map((t) => t.id))).finally(() => setGifsInit(1))
  }, [])

  // Ollama models + image/video models (ComfyUI files) that are on disk.
  const installedNames = useMemo(
    () => new Set([...installed.map((m) => m.name), ...comfyInstalled, ...comfyFound.models.map((m) => m.model)]),
    [installed, comfyInstalled, comfyFound]
  )
  // Per feature: which model fits this PC and whether it's installed (src/modelState.js).
  // Downloads: running/queued → 'downloading'; failed, or left unfinished last time → 'incomplete'.
  const downloads = useMemo(() => {
    const d = {}
    for (const m of pulls.pending) d[m] = { state: 'incomplete' }
    for (const [m, j] of Object.entries(pulls.jobs)) {
      if (j.state === 'queued' || j.state === 'downloading') d[m] = { ...j, state: 'downloading' }
      else if (j.state === 'error') d[m] = { ...j, state: 'incomplete' }
      else delete d[m]
    }
    return d
  }, [pulls])
  const states = useMemo(
    () => featureStates({ hw, installedNames, chosen: appSettings?.features || {}, downloads, found: comfyFound.models }),
    [hw, installedNames, appSettings, downloads, comfyFound]
  )
  // Changes when a download finishes, so the installed list is refreshed right away.
  const doneKey = Object.entries(pulls.jobs)
    .filter(([, j]) => j.state === 'done')
    .map(([m]) => m)
    .join('|')
  // The feature in use. Older saves (and "Other installed models") have none: then prefer a feature the
  // user picked in setup/Settings that runs this model, so General chat isn't shown as Coding.
  const activeFeature = useMemo(() => {
    if (featureId || !model) return featureId
    const picked = appSettings?.features || {}
    const lower = String(model).toLowerCase()
    return (
      states.find((s) => s.installedEntry && s.installedEntry.model.toLowerCase() === lower && picked[s.feature.id] === s.installedEntry.id)
        ?.feature.id || null
    )
  }, [featureId, model, states, appSettings])
  const slot = model ? modelSettings(model, states, activeFeature) : null
  const isMedia = slot?.feature?.runtime === 'comfyui'
  const sttReady = states.some((s) => s.feature.id === 'stt' && s.state === 'installed')
  const ttsReady = states.some((s) => s.feature.id === 'tts' && s.state === 'installed')
  const voice = { ready: ttsReady, sid: voicePrefs.sid, speed: voicePrefs.speed }
  const chatList = useMemo(() => Object.values(chats).sort((a, b) => b.updatedAt - a.updatedAt), [chats])
  // Chats in a folder that has a password and isn't unlocked: left out of Search, projects and the sidebar.
  const lockedFolderIds = useMemo(
    () => new Set(folders.filter((f) => f.password && !unlockedFolders.has(f.id)).map((f) => f.id)),
    [folders, unlockedFolders]
  )
  const visibleChats = useMemo(() => chatList.filter((c) => !lockedFolderIds.has(c.folderId)), [chatList, lockedFolderIds])

  const reloadChats = useCallback(async () => {
    const list = await loadChats()
    setChats(Object.fromEntries(list.map((c) => [c.id, c])))
  }, [])

  useEffect(() => {
    reloadChats().catch((e) => setError('Could not load chats: ' + e.message))
    loadProjects().then(setProjects).catch(() => {})
    loadFolders().then(setFolders).catch(() => {})
  }, [reloadChats])

  // Phone or Mac (chats live on the PC): pick up chats made on another device whenever this tab comes back
  // into view. Not while a reply is streaming in, which would be overwritten by the copy on the PC.
  const statusRef = useRef(status)
  statusRef.current = status
  useEffect(() => {
    if (!isRemote) return
    const onShow = () => {
      if (document.visibilityState !== 'visible' || statusRef.current !== 'idle') return
      reloadChats().catch(() => {})
      loadProjects().then(setProjects).catch(() => {})
      loadFolders().then(setFolders).catch(() => {})
    }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [reloadChats])

  useEffect(() => {
    remember('unix.model', model)
    remember('unix.feature', featureId)
  }, [model, featureId])
  useEffect(() => {
    remember('unix.sidebar', collapsed)
  }, [collapsed])
  // Phone width: the sidebar is a drawer that slides over the page (src/PhoneLayout.jsx).
  const narrow = useNarrow()
  useVisibleViewport(narrow)
  const [drawerOpen, setDrawerOpen] = useState(false)
  useEffect(() => {
    if (!narrow) setDrawerOpen(false)
  }, [narrow])
  // Picking anything in the drawer closes it.
  const fromDrawer = (fn) => (...args) => {
    setDrawerOpen(false)
    return fn(...args)
  }
  useEffect(() => {
    remember('unix.mediaOpts', mediaOpts)
  }, [mediaOpts])
  useEffect(() => {
    remember('unix.voice', voicePrefs)
  }, [voicePrefs])

  // Image/video engine status and generation progress.
  useEffect(() => {
    getComfyStatus().then(setComfyStatus)
    const offStatus = onComfyStatus(setComfyStatus)
    const offProgress = onMediaProgress((p) => {
      if (p.jobId === mediaJobRef.current) setMediaProgress(p)
    })
    return () => {
      offStatus()
      offProgress()
    }
  }, [])
  useEffect(() => {
    remember('unix.name', name)
  }, [name])

  // Ctrl+K opens search.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (mobileRef.current) return showMobileNotice()
        setSearchOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Hardware scan (cached by the main process), app settings (setup state), download progress.
  useEffect(() => {
    scanHardware().then(setHw).catch(() => {})
    getSettings().then(setAppSettings)
    getPullStatus().then(setPulls)
    return onPullProgress(setPulls)
  }, [])
  const rescanHardware = () => scanHardware(true).then(setHw)

  // No model chosen yet (first run), or the saved one was removed: use the first installed feature,
  // else any installed model, else nothing (the home screen then points to Settings → Models).
  useEffect(() => {
    if (!modelsLoaded || (model && installedNames.has(model))) return
    // Prefer a feature the user picked in setup/Settings: an unpicked one can also show as installed
    // when it shares a model with a picked one (Coding falls back to General chat's Gemma 4).
    const picked = appSettings?.features || {}
    // An opt-in feature (Experimental) is never picked for the user, only chosen in the model menu.
    const optInModels = new Set(states.filter((s) => s.feature.optIn && s.installedEntry).map((s) => s.installedEntry.model.toLowerCase()))
    const ready = states.filter((s) => s.state === 'installed' && !s.feature.optIn)
    const first = ready.find((s) => picked[s.feature.id] === s.installedEntry.id) || ready[0]
    const next = first?.installedEntry.model || installed.find((m) => !optInModels.has(m.name.toLowerCase()))?.name || null
    if (next !== model) {
      setModel(next)
      setFeatureId(first ? first.feature.id : null)
    }
  }, [model, modelsLoaded, states, installed, installedNames, appSettings])

  // The Ollama engine starts with the app; follow its status.
  useEffect(() => {
    getEngineStatus().then(setEngine)
    return onEngineStatus(setEngine)
  }, [])
  const engineReady = engine.state === 'ready'

  // Installed models (refresh occasionally so new pulls show up). Only once the engine is up.
  const refreshModels = useCallback(
    () =>
      Promise.all([listModels(), getComfyInstalled().then(setComfyInstalled), getComfyFound().then(setComfyFound)])
        .then(([m]) => {
          setInstalled(m)
          setModelsLoaded(true)
          setError((e) => (e.startsWith('Cannot reach Ollama') ? '' : e))
        })
        .catch(() => setError('Cannot reach Ollama. Try restarting the engine.')),
    []
  )
  useEffect(() => {
    if (!engineReady) return undefined
    refreshModels()
    const t = setInterval(refreshModels, 15000)
    return () => clearInterval(t)
  }, [engineReady, doneKey, refreshModels])

  // GPU residency of the active model.
  useEffect(() => {
    if (!engineReady) {
      setGpu(null)
      return undefined
    }
    const poll = async () => {
      const loaded = await listLoaded().catch(() => [])
      const m = loaded.find((x) => x.name === model || x.model === model)
      setGpu(m ? { vram: m.size_vram, total: m.size } : null)
    }
    poll()
    const t = setInterval(poll, 3000)
    return () => clearInterval(t)
  }, [model, status, engineReady])

  // On switch: free VRAM held by other models, then load the new one (only one big model fits in 16 GB).
  //   nextFeature: the feature it was picked for (null for "Other installed models").
  async function switchModel(next, nextFeature = null) {
    if (status !== 'idle') return
    // Same model, other feature (e.g. Coding → General chat on Gemma 4): already loaded, only the
    // instructions change.
    if (next === model) return setFeatureId(nextFeature ?? activeFeature)
    setModel(next)
    setFeatureId(nextFeature)
    setError('')
    if (!installedNames.has(next)) return
    const nextInfo = modelSettings(next, states, nextFeature)
    const nextIsMedia = nextInfo?.feature?.runtime === 'comfyui'
    setStatus('loading')
    setLoadingInfo(
      nextIsMedia
        ? { title: 'Freeing graphics memory…', detail: `Getting ready for ${nextInfo.feature.label.toLowerCase()}.` }
        : {
            title: `Loading ${nextInfo?.name || shortName(next)} into VRAM…`,
            detail: 'This can take up to half a minute. You can type again as soon as it’s ready.',
          }
    )
    try {
      // Image/video: just free the GPU from chat models; ComfyUI loads its model when generating.
      if (nextIsMedia) {
        const loaded = await listLoaded().catch(() => [])
        await Promise.all(loaded.map((m) => unloadModel(m.name)))
        return
      }
      await freeMedia() // ComfyUI keeps its model in VRAM otherwise
      const loaded = await listLoaded()
      await Promise.all(loaded.filter((m) => m.name !== next).map((m) => unloadModel(m.name)))
      const s = modelSettings(next, states, nextFeature)
      await preloadModel(next, s?.num_ctx ?? DEFAULT_CTX)
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setStatus('idle')
      setLoadingInfo(null)
    }
  }

  function touchProject(id) {
    if (id) updateProject(id, {})
  }

  // The id for a new chat. Outside a project it's the start page's draft id, which may already have a folder; in a
  // project the project's folder is used, so one picked for the draft is let go.
  function takeChatId(projectId) {
    if (!projectId) {
      setDraftChatId(newId())
      return draftChatId
    }
    if (isDesktop && view.name === 'home') {
      workspace('clear', draftChatId)
      setDraftChatId(newId())
    }
    return newId()
  }

  // Send a message: continue the open chat, or start a new one (optionally inside a project).
  // files: attachments already stored on the PC by the composer ([{ name, path, kind, size }]).
  function send(text, projectForNew = null, files = []) {
    if (status !== 'idle' || mobileMode) return false
    if (!engineReady) {
      setError('The AI engine is not running yet.')
      return false
    }
    if (!model) {
      setError('No model is installed yet.')
      return false
    }
    if (!installedNames.has(model)) {
      setError(`This model isn't downloaded yet. Get it in Settings → Models.`)
      return false
    }
    setError('')
    if (isMedia) {
      sendMedia(text, projectForNew)
      return true
    }
    const now = Date.now()
    const existing = view.name === 'chat' ? chatsRef.current[view.id] : null
    const base = existing || {
      id: takeChatId(projectForNew),
      title: titleFrom(text || files[0]?.name || 'Files'),
      projectId: projectForNew,
      createdAt: now,
      messages: [],
      web: draftWeb,
    }
    const history = [...base.messages, { role: 'user', content: text, ...(files.length ? { files } : {}) }]
    const chat = {
      ...base,
      updatedAt: now,
      messages: [...history, { role: 'assistant', content: '', thinking: '', model }],
    }
    setChats((cs) => ({ ...cs, [chat.id]: chat }))
    saveChat(chat)
    touchProject(chat.projectId)
    setView({ name: 'chat', id: chat.id })
    generate(chat, history)
    return true
  }

  async function generate(chat, history) {
    const id = chat.id
    setStatus('generating')
    setGenChatId(id)
    const project = projects.find((p) => p.id === chat.projectId)
    const num_ctx = slot?.num_ctx ?? DEFAULT_CTX
    // The globe: search the web for this reply. Models marked tools:false in the catalog can't call tools: web
    // search uses the simple mode for them, and attachments go in only as far as they fit.
    const useWeb = !!chat.web && webReady
    const toolsOn = slot?.tools !== false
    const coding = (slot?.feature?.id || activeFeature) === 'coding'
    // The working folder, if there is one: the project's (set on the project page), or the chat's own (set in the
    // message box) when it isn't in a project.
    const wsId = chat.projectId || id
    const wsDir = toolsOn ? (await workspace('get', wsId).catch(() => null))?.dir || null : null

    let reply = { role: 'assistant', content: '', thinking: '', model }
    setWarming(firstReplyRef.current)
    firstReplyRef.current = false
    const put = () =>
      setChats((cs) => (cs[id] ? { ...cs, [id]: { ...cs[id], messages: [...history, reply] } } : cs))

    const controller = new AbortController()
    const signal = controller.signal
    abortRef.current = controller
    const onUpdate = (patch) => {
      setWarming(false)
      reply = { ...reply, ...patch }
      put()
    }
    // Files this reply made, and changes it made in the working folder (each can be undone).
    let outputs = []
    let changes = []
    const onOutput = (file) => {
      outputs = [...outputs, file]
      onUpdate({ outputs })
    }
    const onChange = (c) => {
      changes = [...changes, c]
      onUpdate({ changes })
    }
    // Ask before running a command or deleting: a card in the reply; Stop counts as "no".
    const ask = (q) =>
      new Promise((resolve) => {
        const finish = (answer) => {
          approvalRef.current = null
          signal.removeEventListener('abort', onAbort)
          onUpdate({ approval: null })
          resolve(answer)
        }
        const onAbort = () => finish('no')
        signal.addEventListener('abort', onAbort, { once: true })
        approvalRef.current = { resolve: finish }
        onUpdate({ approval: q })
      })
    // What the model read in attached files this reply (shown above the reply, like web searches).
    let fileSteps = []
    const onFileStep = (step, i) => {
      if (i === undefined) {
        fileSteps = [...fileSteps, step]
        onUpdate({ fileSteps })
        return fileSteps.length - 1
      }
      fileSteps = fileSteps.map((s, j) => (j === i ? { ...s, ...step } : s))
      onUpdate({ fileSteps })
      return i
    }
    try {
      // Image/video prompts and results aren't part of the conversation the text model sees. Earlier replies keep
      // the addresses of the pages they used, not the page text. Attachments: what fits goes in with the messages
      // (text and images), the rest through the file tools (src/attachments.js).
      const prepared = await withAttachments(
        history
          .filter((m) => !m.media && !m.kind)
          .map((m) => ({ role: m.role, content: withSources(m), ...(m.files?.length ? { files: m.files } : {}) })),
        { num_ctx, tools: toolsOn, onStep: onFileStep, vision: await modelCanSee(model) }
      )
      const fileTools = toolsOn && prepared.partial
      const forms = prepared.files.some((f) => f.kind === 'pdf' && f.fields?.length)
      const books = prepared.files.some((f) => f.kind === 'xlsx')
      const build = (simple) => {
        const system = [
          slot?.feature?.system,
          project?.instructions && `Project "${project.name}" instructions:\n${project.instructions}`,
          prepared.files.length && fileInstructions(prepared.files, { tools: fileTools && !simple }),
          useWeb && webInstructions({ simple }),
          !simple && toolsOn && docInstructions({ hasFiles: prepared.files.length > 0, forms, books }),
          !simple && wsDir && workspaceInstructions({ dir: wsDir, coding, inProject: !!project }),
        ]
          .filter(Boolean)
          .join('\n\n')
        return [...(system ? [{ role: 'system', content: system }] : []), ...prepared.messages]
      }
      const userText = history[history.length - 1]?.content || ''
      const plain = (messages) =>
        streamChat({
          model,
          messages,
          num_ctx,
          signal,
          onChunk: ({ content, thinking }) =>
            onUpdate({ content: reply.content + content, thinking: reply.thinking + thinking }),
        })
      // Simple mode: no tool calling. Web search runs once for the user's words (if there are any).
      const simple = () =>
        useWeb && userText.trim()
          ? chatWithWebSimple({ model, messages: build(true), num_ctx, signal, userText, onUpdate })
          : plain(build(true))

      const toolsets = []
      if (toolsOn && useWeb) toolsets.push(createWebToolset({ num_ctx, signal, onWeb: (web) => onUpdate({ web }) }))
      if (fileTools) toolsets.push(createFileToolset({ files: prepared.files, num_ctx, onStep: onFileStep }))
      if (toolsOn) toolsets.push(createDocToolset({ files: prepared.files, projectId: wsDir ? wsId : null, onStep: onFileStep, onOutput, onChange }))
      if (wsDir) {
        toolsets.push(
          createWorkspaceToolset({
            projectId: wsId,
            dir: wsDir,
            coding,
            signal,
            onStep: onFileStep,
            onChange,
            ask,
            allowed: (project || chatsRef.current[id] || chat).allowedCommands || [],
            onAllow: (command) => {
              // Saved with the chat when the reply ends.
              if (!project) return setAllowedCommands(id, (list) => [...new Set([...list, command])])
              const p = projectsRef.current.find((x) => x.id === project.id)
              if (p) updateProject(p.id, { allowedCommands: [...new Set([...(p.allowedCommands || []), command])] })
            },
          })
        )
      }
      // Working in a folder takes many small steps; answering a question takes a few.
      const rounds = wsDir ? (num_ctx >= 32768 ? 30 : num_ctx >= 16384 ? 20 : 10) : num_ctx >= 16384 ? 8 : 5
      let stats
      if (toolsets.length) {
        try {
          stats = await chatWithTools({
            model,
            messages: build(false),
            num_ctx,
            signal,
            toolsets,
            rounds,
            onUpdate,
          })
        } catch (e) {
          // A model without tool calling (e.g. one pulled by hand): Ollama refuses the tools.
          if (!(e instanceof NoToolsError)) throw e
          stats = await simple()
        }
      } else {
        stats = useWeb ? await simple() : await plain(build(false))
      }
      if (stats?.eval_count && stats?.eval_duration) {
        reply = { ...reply, tps: stats.eval_count / (stats.eval_duration / 1e9) }
      }
      if (voicePrefs.autoRead && ttsReady && reply.content) {
        speak(reply.content, { key: `${id}:${history.length}`, sid: voicePrefs.sid, speed: voicePrefs.speed })
      }
    } catch (e) {
      if (e.name === 'AbortError') reply = { ...reply, stopped: true }
      else setError(String(e.message || e))
    } finally {
      abortRef.current = null
      approvalRef.current = null
      if (reply.approval) reply = { ...reply, approval: null }
      setWarming(false)
      put()
      const latest = chatsRef.current[id]
      if (latest) saveChat({ ...latest, messages: [...history, reply], updatedAt: Date.now() })
      setStatus('idle')
      setGenChatId(null)
    }
    // A finished file opens in the preview by itself, if its chat is still the one on screen.
    if (outputs.length && viewRef.current?.name === 'chat' && viewRef.current.id === id) setPreview(outputs[outputs.length - 1])
    if (!reply.stopped && reply.content) {
      addReaction(id, history, reply, slot?.num_ctx ?? DEFAULT_CTX).catch(() => {})
    }
  }

  // Maybe put a reaction GIF under a finished reply (rules in src/themeGifs.js). The reply text is untouched.
  async function addReaction(id, history, reply, num_ctx) {
    const { theme, gifs, on } = reactionRef.current
    if (!on || !gifs.length) return
    const userText = history[history.length - 1]?.content || ''
    const choice = chooseReaction({ history, text: userText, gifs })
    if (!choice) return
    let g = choice.gif
    if (!g) {
      // Several topics at once: let the model pick (or say none).
      const names = choice.ask.map((x) => x.file.replace(/\.[^.]+$/, ''))
      const answer = await askReactionGif({ model: reply.model, num_ctx, userText, replyText: reply.content, options: names })
      if (answer === 'none') return
      g = answer ? choice.ask[names.indexOf(answer)] : choice.fallback
    }
    if (!g) return
    const ref = gifRef(theme, g)
    const idx = history.length
    const withGif = (c) => ({ ...c, messages: c.messages.map((m, i) => (i === idx ? { ...m, gif: ref } : m)) })
    // Only if the chat hasn't moved on (a newer message would be overwritten by this save).
    const latest = chatsRef.current[id]
    if (!latest || latest.messages.length !== idx + 1) return
    setChats((cs) => (cs[id]?.messages.length === idx + 1 ? { ...cs, [id]: withGif(cs[id]) } : cs))
    saveChat(withGif({ ...latest, messages: [...history, reply], updatedAt: Date.now() }))
  }

  // Image/video: one generation per message. The reply holds the saved files (or an error).
  async function sendMedia(text, projectForNew) {
    const kind = slot.feature.id // 'image' | 'video'
    const opts = mediaOpts[kind] || {}
    const now = Date.now()
    const existing = view.name === 'chat' ? chatsRef.current[view.id] : null
    const base = existing || { id: takeChatId(projectForNew), title: titleFrom(text), projectId: projectForNew, createdAt: now, messages: [] }
    const history = [...base.messages, { role: 'user', content: text, media: true }]
    let reply = { role: 'assistant', content: '', model, modelName: slot.name, kind, prompt: text, ...opts }
    const id = base.id
    const put = () => setChats((cs) => ({ ...cs, [id]: { ...(cs[id] || base), updatedAt: Date.now(), messages: [...history, reply] } }))
    put()
    saveChat({ ...base, updatedAt: now, messages: [...history, reply] })
    touchProject(base.projectId)
    setView({ name: 'chat', id })

    const jobId = newId()
    mediaJobRef.current = jobId
    setMediaProgress({ jobId, stage: comfyStatus.state === 'ready' ? 'queued' : 'starting' })
    setStatus('generating')
    setGenChatId(id)
    try {
      const r = await generateMedia({ jobId, modelId: slot.id, prompt: text, ...opts })
      if (r.ok) reply = { ...reply, media: r.files, seed: r.seed, took: r.took }
      else if (r.error === 'Stopped.') reply = { ...reply, stopped: true }
      else reply = { ...reply, error: r.error }
    } finally {
      put()
      const latest = chatsRef.current[id] || base
      saveChat({ ...latest, messages: [...history, reply], updatedAt: Date.now() })
      mediaJobRef.current = null
      setMediaProgress(null)
      setStatus('idle')
      setGenChatId(null)
    }
  }

  function renameChat(id, title) {
    const t = title.trim()
    const c = chatsRef.current[id]
    if (!c || !t || t === c.title) return
    const next = { ...c, title: t }
    setChats((cs) => ({ ...cs, [id]: next }))
    saveChat(next)
  }

  function removeChat(id) {
    if (genChatId === id) abortRef.current?.abort()
    // The PC copies the chat and its attachments to Backup chats, then deletes them (deleteChat in electron/main.cjs).
    setPreview((p) => ((chatsRef.current[id]?.messages || []).some((m) => [...(m.files || []), ...(m.outputs || [])].some((f) => f.path === p?.path)) ? null : p))
    setChats((cs) => {
      const { [id]: _, ...rest } = cs
      return rest
    })
    deleteChat(id)
    if (view.name === 'chat' && view.id === id) setView({ name: 'home' })
  }

  function createProject({ name, description }) {
    const now = Date.now()
    const p = { id: newId(), name, description, instructions: '', createdAt: now, updatedAt: now }
    const next = [...projects, p]
    setProjects(next)
    saveProjects(next)
    setView({ name: 'project', id: p.id })
  }

  function updateProject(id, patch) {
    const next = projects.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p))
    setProjects(next)
    saveProjects(next)
  }

  function removeProject(id) {
    if (isDesktop) workspace('clear', id) // the folder and its files stay; only the link to it goes
    const next = projects.filter((p) => p.id !== id)
    setProjects(next)
    saveProjects(next)
    // Keep the chats; they just leave the project.
    for (const c of Object.values(chatsRef.current)) {
      if (c.projectId === id) {
        const moved = { ...c, projectId: null }
        setChats((cs) => ({ ...cs, [c.id]: moved }))
        saveChat(moved)
      }
    }
    setView({ name: 'projects' })
  }

  // ---------- Sidebar folders ----------
  const foldersRef = useRef(folders)
  foldersRef.current = folders
  function putFolders(next) {
    setFolders(next)
    saveFolders(next)
  }
  function setChatFolder(chatId, folderId) {
    const c = chatsRef.current[chatId]
    if (!c || (c.folderId || null) === folderId) return
    const next = { ...c, folderId }
    setChats((cs) => ({ ...cs, [chatId]: next }))
    // Not while a reply streams into it: the reply's own save comes last and keeps the folder.
    if (!(status === 'generating' && genChatId === chatId)) saveChat(next)
  }
  const unlockFolder = (id) => setUnlockedFolders((s) => new Set(s).add(id))
  // Sidebar actions (see Sidebar.jsx). 'unlock' takes a function to run once the folder is open.
  function onFolder(action, a, b) {
    const f = foldersRef.current.find((x) => x.id === a)
    if (action === 'create') {
      const used = new Set(foldersRef.current.map((x) => x.name))
      let name = 'New folder'
      for (let k = 2; used.has(name); k++) name = `New folder ${k}`
      const folder = { id: newId(), name, createdAt: Date.now() }
      putFolders([...foldersRef.current, folder])
      return folder.id
    }
    if (!f && action !== 'move') return
    if (action === 'rename') {
      const name = String(b || '').trim()
      if (name && name !== f.name) putFolders(foldersRef.current.map((x) => (x.id === a ? { ...x, name } : x)))
    } else if (action === 'move') {
      setChatFolder(a, b || null)
    } else if (action === 'unlock') {
      if (!f.password || unlockedFolders.has(f.id)) return b?.()
      setFolderDialog({ mode: 'unlock', id: f.id, then: b })
    } else if (action === 'lock') {
      setUnlockedFolders((s) => {
        const n = new Set(s)
        n.delete(f.id)
        return n
      })
    } else if (action === 'password') {
      setFolderDialog({ mode: f.password ? 'change' : 'set', id: f.id })
    } else if (action === 'removePassword') {
      setFolderDialog({ mode: 'remove', id: f.id })
    } else if (action === 'delete') {
      setFolderDialog({ mode: 'delete', id: f.id })
    }
  }
  // withChats: its chats are deleted too (each goes to Backup chats first); otherwise they move to Recents.
  function deleteFolder(id, withChats = false) {
    for (const c of Object.values(chatsRef.current)) {
      if (c.folderId !== id) continue
      if (withChats) removeChat(c.id)
      else setChatFolder(c.id, null)
    }
    putFolders(foldersRef.current.filter((x) => x.id !== id))
    setUnlockedFolders((s) => {
      const n = new Set(s)
      n.delete(id)
      return n
    })
  }
  // The password dialog's answer → an error message to show, or nothing when it's done.
  async function submitFolderPassword({ current, next, withChats }) {
    const d = folderDialog
    const f = foldersRef.current.find((x) => x.id === d.id)
    if (!f) return setFolderDialog(null)
    // Deleting a folder without a password needs none.
    const needs = d.mode !== 'set' && !(d.mode === 'delete' && !f.password)
    if (needs && !(await checkPassword(current, f.password))) return 'That password is wrong.'
    if (d.mode === 'unlock') {
      unlockFolder(f.id)
      setFolderDialog(null)
      d.then?.()
      return
    }
    if (d.mode === 'delete') {
      setFolderDialog(null)
      deleteFolder(f.id, withChats)
      return
    }
    const password = d.mode === 'remove' ? undefined : await hashPassword(next)
    putFolders(foldersRef.current.map((x) => (x.id === f.id ? { ...x, password } : x)))
    // Just set or changed: it stays open until "Lock now" or Unix closes, like after unlocking.
    if (password) unlockFolder(f.id)
    setFolderDialog(null)
  }
  // A chat whose folder was locked while it was open: back to the start page, and its file preview closes.
  const openIsHidden = view.name === 'chat' && lockedFolderIds.has(chats[view.id]?.folderId)
  useEffect(() => {
    if (!openIsHidden) return
    setView({ name: 'home' })
    setPreview(null)
  }, [openIsHidden])

  // Turning Mobile mode on pauses chat here: a reply or image still being made is stopped first.
  async function setMobileMode(on) {
    if (on && status === 'generating') {
      if (!confirm('A reply is still being written. Stop it and turn on Mobile mode?')) return
      if (mediaJobRef.current) stopMedia()
      else abortRef.current?.abort()
    }
    if (!isDesktop) {
      setBrowserMobile(on)
      remember('unix.mobileMode', on)
      return
    }
    setAppSettings((s) => ({ ...s, mobileMode: on }))
    const next = await updateSettings({ mobileMode: on })
    if (next) setAppSettings(next)
    // Chats made on the phone while Mobile mode was on are in the chats folder now.
    if (!on) {
      reloadChats().catch(() => {})
      loadProjects().then(setProjects).catch(() => {})
      loadFolders().then(setFolders).catch(() => {})
    }
  }

  // Commands a chat with its own working folder may run without asking (a project keeps its own list).
  function setAllowedCommands(chatId, change) {
    const c = chatsRef.current[chatId]
    if (!c) return
    const next = { ...c, allowedCommands: change(c.allowedCommands || []) }
    setChats((cs) => (cs[chatId] ? { ...cs, [chatId]: { ...cs[chatId], allowedCommands: next.allowedCommands } } : cs))
    // Not while a reply streams into it: the reply's own save comes last and keeps the list.
    if (!abortRef.current) saveChat(next)
  }

  // The approval card in a reply: 'yes' | 'no' | 'always'.
  const answerApproval = (answer) => approvalRef.current?.resolve(answer)

  // Undo changes a reply made in the working folder (all of them, or one file).
  async function undoChanges(chatId, msgIndex, ids) {
    const c = chatsRef.current[chatId]
    if (!c) return
    const r = await workspace('undo', c.projectId || chatId, ids)
    if (!r?.ok) return setError(r?.error || 'Could not undo.')
    const latest = chatsRef.current[chatId]
    const next = {
      ...latest,
      messages: latest.messages.map((m, i) =>
        i === msgIndex ? { ...m, changes: (m.changes || []).map((x) => (ids.includes(x.id) ? { ...x, undone: true } : x)) } : m
      ),
    }
    setChats((cs) => ({ ...cs, [chatId]: next }))
    saveChat(next)
  }

  const newChat = () => {
    setDraftProject(null)
    setView({ name: 'home' })
  }

  // The globe. chatId: the open chat (its own setting), or null for the next new chat.
  function toggleWeb(chatId, on) {
    if (on && !webReady) {
      // First time: explain and install on the PC. A phone can only point to the PC's settings.
      if (isDesktop) setWebIntro(true)
      else setError('Web search is turned off on the PC. Turn it on there in Settings → Internet.')
      return
    }
    setChatWeb(chatId, on)
  }
  function setChatWeb(chatId, on) {
    remember('unix.web', on)
    setDraftWeb(on)
    const c = chatId && chatsRef.current[chatId]
    if (c) {
      const next = { ...c, web: on }
      setChats((cs) => ({ ...cs, [c.id]: next }))
      // Not while a reply streams into it: the reply's own save comes last and keeps this setting.
      if (!(status === 'generating' && genChatId === c.id)) saveChat(next)
    }
  }

  // First run (desktop): setup until the user has picked features and downloaded models.
  if (isDesktop && !appSettings) return <div className="shell" />
  if (isDesktop && !appSettings.setupDone) {
    return <Setup hw={hw} initial={appSettings} onDone={setAppSettings} />
  }

  const mediaKind = isMedia ? slot.feature.id : null
  const gpuPct = gpu && gpu.total ? Math.round((gpu.vram / gpu.total) * 100) : null
  const pills = (
    <div className="status">
      {comfyStatus.state === 'starting' && <span className="pill warn">Starting the image engine…</span>}
      {comfyStatus.state === 'error' && (
        <span className="pill bad" title={comfyStatus.log || ''}>
          Image engine: {comfyStatus.error}
        </span>
      )}
      {gpuPct !== null && status !== 'loading' && (
        <span
          className={`pill ${gpuPct === 100 ? 'ok' : slot?.offload ? 'warn' : 'bad'}`}
          title="Share of the model held in GPU memory. Below 100% means part of it spilled to CPU/system RAM and will be slower."
        >
          {gpuPct === 100 ? '100% GPU' : `${gpuPct}% GPU / ${100 - gpuPct}% CPU`}
        </span>
      )}
    </div>
  )

  const composerProps = {
    status,
    onStop: () => (mediaJobRef.current ? stopMedia() : abortRef.current?.abort()),
    model,
    featureId: activeFeature,
    onModel: switchModel,
    installed,
    features: states,
    modelsLoaded,
    sttReady,
    onError: setError,
    mediaKind,
    mediaOpts: mediaKind ? mediaOpts[mediaKind] : null,
    onMediaOpts: (patch) => setMediaOpts((o) => ({ ...o, [mediaKind]: { ...o[mediaKind], ...patch } })),
    onGetModel: (featureId) => setView({ name: 'settings', focus: featureId || 'models' }),
    projects,
    // The globe is shown in the app (PC or phone), for text models.
    webAvailable: !!webStatus && !mediaKind,
    // Attachments: text models only (image/video prompts are just words). Not in the plain browser dev page.
    attachAvailable: (isDesktop || isRemote) && !mediaKind,
  }
  // The folder button: chats outside a project, with a model that can use files (a project's folder is on its page).
  const folderButton = (chatId, title) =>
    (isDesktop || isRemote) && !mediaKind && slot?.tools !== false ? (
      <ChatFolder
        id={chatId}
        title={title}
        busy={status !== 'idle'}
        allowed={chats[chatId]?.allowedCommands}
        onAllowed={(list) => setAllowedCommands(chatId, () => list)}
        onError={setError}
      />
    ) : null
  const placeholderFor =
    mediaKind === 'image'
      ? 'Describe the image you want…'
      : mediaKind === 'video'
        ? 'Describe the video clip you want…'
        : `Message ${slot?.feature ? slot.feature.label : shortName(model || 'Unix')}…`

  let content
  const openChat = view.name === 'chat' ? chats[view.id] : null
  if (view.name === 'chat' && openChat) {
    const project = projects.find((p) => p.id === openChat.projectId)
    content = (
      <>
        <div className="topbar">
          <div className="topbar-title">
            {project && (
              <button className="crumb" onClick={() => setView({ name: 'project', id: project.id })}>
                <FolderIcon width={14} height={14} /> {project.name} /
              </button>
            )}
            <span>{openChat.title}</span>
          </div>
          {project && <WorkingFolderChip projectId={project.id} />}
          {pills}
        </div>
        <div className="chat-scroll">
          <ChatView
            chat={openChat}
            reactions={gifPrefs.inchat ? { theme, gifs: themeGifs.inchat } : null}
            generating={status === 'generating' && genChatId === openChat.id}
            warming={warming && genChatId === openChat.id}
            mediaProgress={mediaProgress}
            voice={voice}
            onPreview={setPreview}
            previewPath={preview?.path}
            onApprove={answerApproval}
            inProject={!!project}
            onUndo={(i, ids) => undoChanges(openChat.id, i, ids)}
          />
        </div>
        <Composer
          key={openChat.id}
          {...composerProps}
          autoFocus
          placeholder={placeholderFor}
          projectId={openChat.projectId}
          onProject={null}
          folder={openChat.projectId ? null : folderButton(openChat.id, openChat.title)}
          onSend={(t, files) => send(t, null, files)}
          web={!!openChat.web && webReady}
          onWeb={(on) => toggleWeb(openChat.id, on)}
        />
      </>
    )
  } else if (view.name === 'projects') {
    content = (
      <ProjectsPage
        projects={projects}
        chats={visibleChats}
        onCreate={createProject}
        onOpen={(id) => setView({ name: 'project', id })}
      />
    )
  } else if (view.name === 'project' && projects.find((p) => p.id === view.id)) {
    const project = projects.find((p) => p.id === view.id)
    content = (
      <ProjectPage
        key={project.id}
        project={project}
        chats={visibleChats}
        onBack={() => setView({ name: 'projects' })}
        onUpdate={(patch) => updateProject(project.id, patch)}
        onDelete={() => removeProject(project.id)}
        onOpenChat={(id) => setView({ name: 'chat', id })}
        composer={
          <Composer
            {...composerProps}
            placeholder={`Start a chat in ${project.name}…`}
            projectId={project.id}
            onProject={null}
            onSend={(t, files) => send(t, project.id, files)}
            web={draftWeb && webReady}
            onWeb={(on) => toggleWeb(null, on)}
          />
        }
      />
    )
  } else if (view.name === 'settings') {
    content = (
      <Settings
        name={name}
        onName={setName}
        onChatsMoved={reloadChats}
        hw={hw}
        states={states}
        onRescan={rescanHardware}
        installed={installed}
        foundUnknown={comfyFound.unknown}
        engine={engine}
        comfyStatus={comfyStatus}
        voicePrefs={voicePrefs}
        onVoicePrefs={(p) => setVoicePrefs((v) => ({ ...v, ...p }))}
        ttsReady={ttsReady}
        sttReady={sttReady}
        appSettings={appSettings}
        onAppSettings={setAppSettings}
        onModelsChanged={refreshModels}
        focus={view.focus}
        mobileMode={mobileMode}
        onMobileMode={setMobileMode}
        webStatus={webStatus}
      />
    )
  } else {
    content = (
      <>
        <HomeArt />
        <div className="topbar home-topbar">{pills}</div>
        <div className="home">
          {gifPrefs.inchat && themeGifs.inchat.length > 0 && <GreetingGif gifs={themeGifs.inchat} />}
          <h1 className="greet">
            <span className="logo" aria-hidden="true" />
            {greeting()}
            {name.trim() ? `, ${name.trim()}` : ''}
          </h1>
          {isDesktop && modelsLoaded && !installedNames.size && (
            <div className="no-models">
              No models are installed yet.{' '}
              <button className="primary" onClick={() => setView({ name: 'settings', focus: 'models' })}>
                Choose models
              </button>
            </div>
          )}
          <Composer
            {...composerProps}
            autoFocus
            placeholder={mediaKind ? placeholderFor : 'How can I help you today?'}
            projectId={draftProject}
            onProject={setDraftProject}
            folder={draftProject ? null : folderButton(draftChatId, 'New chat')}
            onSend={(t, files) => send(t, draftProject, files)}
            web={draftWeb && webReady}
            onWeb={(on) => toggleWeb(null, on)}
          />
        </div>
      </>
    )
  }

  // Mobile mode: everything except Settings shows the lock instead of chat.
  if (mobileMode && view.name !== 'settings') content = <MobileModeLock onTurnOff={() => setMobileMode(false)} />

  return (
    <div className={`shell ${narrow ? 'narrow' : ''}`}>
      {narrow && drawerOpen && <div className="drawer-scrim" onClick={() => setDrawerOpen(false)} />}
      <Sidebar
        collapsed={narrow ? false : collapsed}
        drawer={narrow ? (drawerOpen ? 'open' : 'closed') : null}
        onToggle={narrow ? () => setDrawerOpen(false) : () => setCollapsed((c) => !c)}
        chats={chatList}
        projects={projects}
        folders={folders}
        unlocked={unlockedFolders}
        onFolder={onFolder}
        view={view}
        onNav={fromDrawer((v) => (v.name === 'settings' ? setView(v) : unlessMobile(setView)(v)))}
        onNewChat={fromDrawer(unlessMobile(newChat))}
        onSearch={fromDrawer(unlessMobile(() => setSearchOpen(true)))}
        onRename={renameChat}
        onDelete={removeChat}
        mobileMode={mobileMode}
        onMobileMode={setMobileMode}
        gif={
          gifPrefs.outchat && themeGifs.outchat.length > 0 ? (
            <OutchatGif key={theme} gifs={themeGifs.outchat} busy={status === 'generating'} />
          ) : null
        }
      />
      <div className="main">
        {narrow && (
          <button className="icon-btn drawer-btn" title="Open menu" aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
            <SidebarIcon />
          </button>
        )}
        <EngineBanner engine={engine} />
        {error && (
          <div className="error" onClick={() => setError('')} title="Click to dismiss">
            {error}
          </div>
        )}
        {content}
        {mobileNotice && (
          <div className="mobile-notice" role="status">
            Mobile mode is on. Turn it off to use Unix here.
          </div>
        )}
      </div>
      {preview && view.name !== 'settings' && !mobileMode && (
        <FilePreview file={preview} narrow={narrow} onClose={() => setPreview(null)} />
      )}
      {!isDesktop && matchMedia('(pointer: coarse)').matches && <PullToRefresh />}
      {loadingInfo && <LoadingOverlay info={loadingInfo} />}
      {webIntro && (
        <WebIntro
          status={webStatus}
          onClose={() => setWebIntro(false)}
          onReady={() => {
            setWebIntro(false)
            setChatWeb(view.name === 'chat' ? view.id : null, true)
          }}
        />
      )}
      {folderDialog && folders.some((f) => f.id === folderDialog.id) && (
        <FolderPassword
          key={`${folderDialog.mode}-${folderDialog.id}`}
          mode={folderDialog.mode}
          folder={folders.find((f) => f.id === folderDialog.id)}
          chatCount={Object.values(chats).filter((c) => c.folderId === folderDialog.id).length}
          onSubmit={submitFolderPassword}
          onClose={() => setFolderDialog(null)}
        />
      )}
      {searchOpen && (
        <SearchModal
          chats={visibleChats}
          projects={projects}
          onClose={() => setSearchOpen(false)}
          onOpen={(id) => {
            setSearchOpen(false)
            setView({ name: 'chat', id })
          }}
        />
      )}
    </div>
  )
}

// Covers the whole window while a model loads into VRAM, and swallows clicks and keys so nothing is
// sent by accident. When it closes, the cursor goes back to the message box.
function LoadingOverlay({ info }) {
  useEffect(() => {
    document.activeElement?.blur?.()
    const block = (e) => {
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', block, true)
    window.addEventListener('keypress', block, true)
    window.addEventListener('paste', block, true)
    return () => {
      window.removeEventListener('keydown', block, true)
      window.removeEventListener('keypress', block, true)
      window.removeEventListener('paste', block, true)
      setTimeout(() => document.querySelector('.composer textarea')?.focus(), 0)
    }
  }, [])
  return (
    <div className="loading-overlay" role="alertdialog" aria-busy="true" aria-live="assertive">
      <div className="loading-card">
        <span className="spinner big" />
        <div>
          <div className="loading-title">{info.title}</div>
          <div className="dim small">{info.detail}</div>
        </div>
      </div>
    </div>
  )
}

// In a project chat's top bar: the folder the AI works in (files-plan.md, step 4). Click opens it (PC).
function WorkingFolderChip({ projectId }) {
  const [dir, setDir] = useState(null)
  useEffect(() => {
    let alive = true
    workspace('get', projectId).then((r) => alive && setDir(r?.dir || null)).catch(() => {})
    return () => {
      alive = false
    }
  }, [projectId])
  if (!dir) return null
  const name = dir.split(/[\\/]/).filter(Boolean).pop()
  return (
    <button className="crumb ws-chip" title={`Working in ${dir}${isDesktop ? ' · click to open' : ''}`} onClick={() => isDesktop && workspace('open', projectId)}>
      <FolderIcon width={14} height={14} /> {name}
    </button>
  )
}

// Shown while Ollama is starting, or if it failed to start.
function EngineBanner({ engine }) {
  if (engine.state === 'ready' || engine.state === 'stopped') return null
  if (engine.state === 'starting' || engine.state === 'stopping') {
    return <div className="engine-banner">{engine.state === 'starting' ? 'Starting engine…' : 'Stopping engine…'}</div>
  }
  return (
    <div className="engine-banner bad">
      <div>
        <strong>The AI engine (Ollama) is not running.</strong> {engine.error}
      </div>
      {engine.log && <pre className="engine-log">{engine.log}</pre>}
      <div className="engine-actions">
        <button className="ghost" onClick={() => restartEngine()}>
          Retry
        </button>
        <button className="ghost" onClick={() => openEngineLog()}>
          Open log
        </button>
      </div>
    </div>
  )
}
