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
  loadChat,
  onChatsChanged,
  CLIENT,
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
import { MobileModePage } from './MobileMode.jsx'
import { acquire, queueState, useGpuQueue, placeText } from './gpuQueue.js'

const DEFAULT_CTX = 8192
const load = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? d
  } catch {
    return d
  }
}
const remember = (k, v) => localStorage.setItem(k, JSON.stringify(v))

// A chat whose reply is being made here, with what another device changed about it (never its messages).
const withOutside = (here, there) => {
  if (!there) return here
  const { title, folderId, web, allowedCommands } = there
  return { ...here, title, folderId, web, allowedCommands }
}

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
  // Replies being made or waiting in line, one per chat: chatId → { state: 'waiting' | 'running', ticket, controller,
  // warming, mediaJob, approve }. The ref is always current; the state redraws the page.
  const [jobs, setJobs] = useState({})
  const jobsRef = useRef(jobs)
  function patchJob(id, patch) {
    const { [id]: job, ...rest } = jobsRef.current
    jobsRef.current = patch ? { ...rest, [id]: { ...job, ...patch } } : rest
    setJobs(jobsRef.current)
  }
  const queue = useGpuQueue()
  // Messages sent in a chat that is still answering: they go out one by one when it's done. chatId → [{ key, text, files, pick }]
  const [followUps, setFollowUps] = useState({})
  const followUpsRef = useRef(followUps)
  function putFollowUps(id, list) {
    const { [id]: _, ...rest } = followUpsRef.current
    followUpsRef.current = list.length ? { ...rest, [id]: list } : rest
    setFollowUps(followUpsRef.current)
  }
  // Chats to highlight in the sidebar: 'done' (a reply finished while another page was open) or 'ask' (it needs an answer).
  const [marks, setMarks] = useState({})
  const mark = (id, m) =>
    setMarks((ms) => {
      if (m) return { ...ms, [id]: m }
      const { [id]: _, ...rest } = ms
      return id in ms ? rest : ms
    })
  // A short message at the bottom of the page.
  const [toast, setToast] = useState('')
  const toastTimer = useRef(null)
  const showToast = (text) => {
    setToast(text)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 4500)
  }
  const [loadingInfo, setLoadingInfo] = useState(null) // { title, detail } while a model loads (full-window overlay)
  const [error, setError] = useState('')
  // The preview panel (src/FilePreview.jsx): the file shown beside the chat, or null.
  const [preview, setPreview] = useState(null)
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
  // Voice settings (Settings → Voice): Kokoro speaker id, speed, read replies automatically.
  const [voicePrefs, setVoicePrefs] = useState(() => load('unix.voice', { sid: 3, speed: 1, autoRead: false }))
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
    setChats((cs) => {
      const next = Object.fromEntries(list.map((c) => [c.id, c]))
      for (const id of Object.keys(jobsRef.current)) if (cs[id]) next[id] = withOutside(cs[id], next[id])
      return next
    })
  }, [])

  useEffect(() => {
    reloadChats().catch((e) => setError('Could not load chats: ' + e.message))
    loadProjects().then(setProjects).catch(() => {})
    loadFolders().then(setFolders).catch(() => {})
  }, [reloadChats])

  // The PC and every device can be used at once: follow what the others change.
  useEffect(
    () =>
      onChatsChanged(async ({ kind, id }) => {
        try {
          if (kind === 'projects') return setProjects(await loadProjects())
          if (kind === 'folders') return setFolders(await loadFolders())
          const c = await loadChat(id)
          if (!c) jobsRef.current[id]?.controller.abort() // deleted there
          setChats((cs) => {
            if (!c) {
              const { [id]: _, ...rest } = cs
              return rest
            }
            const here = cs[id]
            if (here && jobsRef.current[id]) return { ...cs, [id]: withOutside(here, c) }
            return here && here.updatedAt > c.updatedAt ? cs : { ...cs, [id]: c }
          })
        } catch {}
      }),
    []
  )

  // Phone or Mac (chats live on the PC): a tab in the background may have missed changes, so read everything again
  // when it comes back into view. A chat whose reply is being made here keeps its messages (reloadChats).
  useEffect(() => {
    if (!isRemote) return
    const onShow = () => {
      if (document.visibilityState !== 'visible') return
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
      if (Object.values(jobsRef.current).some((j) => j.mediaJob === p.jobId)) setMediaProgress(p)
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
  const busyCount = Object.keys(jobs).length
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
  }, [model, busyCount, engineReady])

  // On switch: free VRAM held by other models, then load the new one (only one big model fits in 16 GB).
  //   nextFeature: the feature it was picked for (null for "Other installed models").
  async function switchModel(next, nextFeature = null) {
    if (loadingInfo) return
    // Same model, other feature (e.g. Coding → General chat on Gemma 4): already loaded, only the
    // instructions change.
    if (next === model) return setFeatureId(nextFeature ?? activeFeature)
    setModel(next)
    setFeatureId(nextFeature)
    setError('')
    if (!installedNames.has(next)) return
    const nextInfo = modelSettings(next, states, nextFeature)
    const nextIsMedia = nextInfo?.feature?.runtime === 'comfyui'
    // Someone is using the graphics card (another chat or device): only pick the model. It loads when it's this
    // chat's turn.
    const release = await acquire({ kind: 'load', ifFree: true }).catch(() => null)
    if (!release) return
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
      await makeRoom(nextIsMedia ? null : next)
      if (nextIsMedia) return
      const s = modelSettings(next, states, nextFeature)
      await preloadModel(next, s?.num_ctx ?? DEFAULT_CTX)
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setLoadingInfo(null)
      release()
    }
  }
  // Only one big model fits on the card: unload what isn't `keep`, and ComfyUI's model when a chat model comes next.
  async function makeRoom(keep) {
    if (keep) await freeMedia()
    const loaded = await listLoaded().catch(() => [])
    await Promise.all(loaded.filter((m) => m.name !== keep).map((m) => unloadModel(m.name)))
    return loaded.some((m) => m.name === keep)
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
  // again: { chatId, pick } of a message that waited for the reply before it.
  // What's picked in the menu now: a message keeps it while it waits, whatever is picked later.
  const currentPick = () => ({ model, slot, activeFeature, isMedia, mediaOpts })
  function send(text, projectForNew = null, files = [], again = null) {
    if (loadingInfo && !again) return false
    const pick = again?.pick || currentPick()
    const { model, slot, isMedia } = pick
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
    const openId = again ? again.chatId : view.name === 'chat' ? view.id : null
    const existing = openId ? chatsRef.current[openId] : null
    if (existing) {
      const other = queueState().tickets.find((t) => t.chatId === existing.id && t.client !== CLIENT)
      if (other) {
        setError(`This chat is being answered on ${other.device}. Wait until that reply is done, or start a new chat.`)
        return false
      }
      // Still answering here: this message goes out when that reply is done.
      if (jobsRef.current[existing.id]) {
        putFollowUps(existing.id, [...(followUpsRef.current[existing.id] || []), { key: newId(), text, files, pick }])
        showToast('Message queued. It’s sent when this chat’s reply is done.')
        return true
      }
    }
    if (isMedia) {
      sendMedia(text, projectForNew, existing, pick)
      return true
    }
    const now = Date.now()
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
    const controller = new AbortController()
    patchJob(chat.id, { state: 'waiting', controller })
    saveChat(chat)
    touchProject(chat.projectId)
    if (!again) setView({ name: 'chat', id: chat.id })
    generate(chat, history, pick, controller)
    return true
  }

  const sendRef = useRef(send)
  sendRef.current = send

  // Wait in line for the graphics card; says so if others go first. Resolves to the function that ends the turn.
  async function myTurn(id, kind, signal) {
    const release = await acquire({
      chatId: id,
      kind,
      signal,
      onWait: (ticketId) => {
        patchJob(id, { ticket: ticketId })
        const s = queueState()
        showToast(`Message queued. ${placeText(s, s.tickets.find((t) => t.id === ticketId))}`)
      },
    })
    patchJob(id, { state: 'running' })
    return release
  }
  // A reply is done (or was stopped): highlight its chat if another page is open, then send what waited behind it.
  function jobDone(id, { stopped = false } = {}) {
    patchJob(id, null)
    const open = viewRef.current?.name === 'chat' && viewRef.current.id === id
    mark(id, !open && !stopped && chatsRef.current[id] ? 'done' : null)
    const [next, ...rest] = followUpsRef.current[id] || []
    if (!next) return
    // After this reply is on the page: the next message is added below it.
    setTimeout(() => {
      putFollowUps(id, rest)
      if (!chatsRef.current[id]) return
      // Couldn't go out (the page says why): keep it, so it isn't lost.
      if (sendRef.current(next.text, null, next.files, { chatId: id, pick: next.pick }) === false) putFollowUps(id, [next, ...rest])
    }, 50)
  }
  const stopJob = (id) => jobsRef.current[id]?.controller.abort()

  async function generate(chat, history, pick, controller) {
    const id = chat.id
    const { model, slot, activeFeature } = pick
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
    const put = () =>
      setChats((cs) => (cs[id] ? { ...cs, [id]: { ...cs[id], messages: [...history, reply] } } : cs))

    const signal = controller.signal
    let release = null
    const onUpdate = (patch) => {
      if (jobsRef.current[id]?.warming) patchJob(id, { warming: false })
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
          if (jobsRef.current[id]) patchJob(id, { approve: null })
          mark(id, null)
          signal.removeEventListener('abort', onAbort)
          onUpdate({ approval: null })
          resolve(answer)
        }
        const onAbort = () => finish('no')
        signal.addEventListener('abort', onAbort, { once: true })
        patchJob(id, { approve: finish })
        onUpdate({ approval: q })
        // The reply holds its turn until it's answered, so say so when another page is open.
        if (!(viewRef.current?.name === 'chat' && viewRef.current.id === id)) {
          mark(id, 'ask')
          showToast('A chat needs your answer before it can go on.')
        }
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
      release = await myTurn(id, 'chat', signal)
      if (!(await makeRoom(model))) patchJob(id, { warming: true }) // the model has to load first
      if (signal.aborted) throw new DOMException('Stopped.', 'AbortError')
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
      if (reply.approval) reply = { ...reply, approval: null }
      const latest = chatsRef.current[id]
      if (latest) {
        const done = { ...latest, messages: [...history, reply], updatedAt: Date.now() }
        setChats((cs) => (cs[id] ? { ...cs, [id]: { ...cs[id], messages: done.messages, updatedAt: done.updatedAt } } : cs))
        chatsRef.current = { ...chatsRef.current, [id]: done } // the next queued message builds on it
        saveChat(done)
      }
      jobDone(id, { stopped: !!reply.stopped })
    }
    // A finished file opens in the preview by itself, if its chat is still the one on screen.
    if (outputs.length && viewRef.current?.name === 'chat' && viewRef.current.id === id) setPreview(outputs[outputs.length - 1])
    // Picking a reaction GIF may ask the model too, so the turn ends after it.
    if (!reply.stopped && reply.content) await addReaction(id, history, reply, slot?.num_ctx ?? DEFAULT_CTX).catch(() => {})
    release?.()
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
  async function sendMedia(text, projectForNew, existing, { model, slot, mediaOpts }) {
    const kind = slot.feature.id // 'image' | 'video'
    const opts = mediaOpts[kind] || {}
    const now = Date.now()
    const base = existing || { id: takeChatId(projectForNew), title: titleFrom(text), projectId: projectForNew, createdAt: now, messages: [] }
    const history = [...base.messages, { role: 'user', content: text, media: true }]
    let reply = { role: 'assistant', content: '', model, modelName: slot.name, kind, prompt: text, ...opts }
    const id = base.id
    const put = (first) => setChats((cs) => (cs[id] || first ? { ...cs, [id]: { ...(cs[id] || base), updatedAt: Date.now(), messages: [...history, reply] } } : cs))
    const controller = new AbortController()
    patchJob(id, { state: 'waiting', controller })
    put(true)
    saveChat({ ...base, updatedAt: now, messages: [...history, reply] })
    touchProject(base.projectId)
    if (!(viewRef.current?.name === 'chat' && viewRef.current.id === id) && !existing) setView({ name: 'chat', id })

    const jobId = newId()
    let release = null
    const onStop = () => stopMedia()
    try {
      release = await myTurn(id, kind, controller.signal)
      controller.signal.addEventListener('abort', onStop, { once: true })
      patchJob(id, { mediaJob: jobId })
      setMediaProgress({ jobId, stage: comfyStatus.state === 'ready' ? 'queued' : 'starting' })
      const r = await generateMedia({ jobId, modelId: slot.id, prompt: text, ...opts })
      if (r.ok) reply = { ...reply, media: r.files, seed: r.seed, took: r.took }
      else if (r.error === 'Stopped.') reply = { ...reply, stopped: true }
      else reply = { ...reply, error: r.error }
    } catch (e) {
      if (e.name === 'AbortError') reply = { ...reply, stopped: true }
      else reply = { ...reply, error: String(e.message || e) }
    } finally {
      controller.signal.removeEventListener('abort', onStop)
      put()
      const latest = chatsRef.current[id]
      if (latest) {
        const done = { ...latest, messages: [...history, reply], updatedAt: Date.now() }
        chatsRef.current = { ...chatsRef.current, [id]: done }
        saveChat(done)
      }
      setMediaProgress(null)
      release?.()
      jobDone(id, { stopped: !!reply.stopped })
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
    putFollowUps(id, [])
    mark(id, null)
    stopJob(id)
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
    const next = projectsRef.current.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p))
    projectsRef.current = next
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
    if (!jobsRef.current[chatId]) saveChat(next)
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

  // Commands a chat with its own working folder may run without asking (a project keeps its own list).
  function setAllowedCommands(chatId, change) {
    const c = chatsRef.current[chatId]
    if (!c) return
    const next = { ...c, allowedCommands: change(c.allowedCommands || []) }
    setChats((cs) => (cs[chatId] ? { ...cs, [chatId]: { ...cs[chatId], allowedCommands: next.allowedCommands } } : cs))
    // Not while a reply streams into it: the reply's own save comes last and keeps the list.
    if (!jobsRef.current[chatId]) saveChat(next)
  }

  // The approval card in a reply: 'yes' | 'no' | 'always'.
  const answerApproval = (chatId, answer) => jobsRef.current[chatId]?.approve?.(answer)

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

  // "Number 2 in the queue…" for a chat that waits, here or on another device. null once its reply is being made here.
  function waitingText(chatId) {
    const job = jobs[chatId]
    if (job) return job.state === 'waiting' ? placeText(queue, queue.tickets.find((t) => t.id === job.ticket)) : null
    const other = queue.tickets.find((t) => t.chatId === chatId && t.client !== CLIENT)
    return other ? `This chat is being answered on ${other.device}${other.place ? ` (number ${other.place} in the queue)` : ''}.` : null
  }
  // Opening a chat clears its highlight; one that needs an answer keeps it until it's answered.
  useEffect(() => {
    if (view.name === 'chat' && marks[view.id] === 'done') mark(view.id, null)
  }, [view, marks])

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
      if (!jobsRef.current[c.id]) saveChat(next)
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
      {gpuPct !== null && !loadingInfo && (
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
    status: loadingInfo ? 'loading' : 'idle',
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
        busy={!!jobs[chatId]}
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
            generating={!!jobs[openChat.id]}
            warming={!!jobs[openChat.id]?.warming}
            waiting={waitingText(openChat.id)}
            followUps={followUps[openChat.id]}
            onCancelFollowUp={(key) => putFollowUps(openChat.id, (followUpsRef.current[openChat.id] || []).filter((f) => f.key !== key))}
            mediaProgress={mediaProgress?.jobId === jobs[openChat.id]?.mediaJob ? mediaProgress : null}
            voice={voice}
            onPreview={setPreview}
            previewPath={preview?.path}
            onApprove={(answer) => answerApproval(openChat.id, answer)}
            inProject={!!project}
            onUndo={(i, ids) => undoChanges(openChat.id, i, ids)}
          />
        </div>
        <Composer
          key={openChat.id}
          {...composerProps}
          status={loadingInfo ? 'loading' : jobs[openChat.id] ? 'generating' : 'idle'}
          onStop={() => stopJob(openChat.id)}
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
  } else if (view.name === 'mobile' && !isRemote) {
    content = <MobileModePage />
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
        onMobileMode={() => setView({ name: 'mobile' })}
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
        onNav={fromDrawer(setView)}
        onNewChat={fromDrawer(newChat)}
        onSearch={fromDrawer(() => setSearchOpen(true))}
        onRename={renameChat}
        onDelete={removeChat}
        marks={marks}
        tickets={queue.tickets}
        gif={
          gifPrefs.outchat && themeGifs.outchat.length > 0 ? (
            <OutchatGif key={theme} gifs={themeGifs.outchat} busy={busyCount > 0} />
          ) : null
        }
      />
      <div className="main">
        {narrow && (
          <button className={`icon-btn drawer-btn ${Object.keys(marks).length ? 'has-mark' : ''}`} title="Open menu" aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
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
        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
      </div>
      {preview && view.name !== 'settings' && view.name !== 'mobile' && (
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
