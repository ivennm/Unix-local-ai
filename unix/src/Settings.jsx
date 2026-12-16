import { useEffect, useMemo, useState } from 'react'
import { isDesktop, isRemote, getSettings, pickFolder, setChatsDir, setImagesDir, setFilesDir, openFolder } from './storage.js'
import { FolderIcon } from './Icons.jsx'
import { remote } from './remote.js'
import { MobileModeSwitch } from './MobileMode.jsx'
import { STATE_LABELS, capacity, fits } from './modelState.js'
import {
  modelsInfo,
  deleteModel,
  moveModels,
  deleteModelsFolder,
  onMoveProgress,
  updateSettings,
  startPull,
  cancelPull,
  forgetPull,
  restartEngine,
  openEngineLog,
  openComfyLog,
} from './ollama.js'
import { shortName } from './Composer.jsx'
import { VOICES, speak, stopSpeaking } from './speech.js'
import { THEMES, applyTheme, savedMode, useThemeState } from './themes.js'
import { useGifPrefs, setGifPrefs, openThemeGifs } from './themeGifs.js'
import { InternetSettings } from './WebSearch.jsx'
import BackupSettings from './Backups.jsx'

const SPACE_MARGIN_GB = 2
const lower = (s) => String(s || '').toLowerCase()
const gb = (bytes) => (bytes / 1e9).toFixed(1)

export default function Settings({
  name,
  onName,
  onChatsMoved,
  hw,
  states,
  onRescan,
  foundUnknown,
  installed,
  engine,
  comfyStatus,
  voicePrefs,
  onVoicePrefs,
  ttsReady,
  sttReady,
  appSettings,
  onAppSettings,
  onModelsChanged,
  focus, // feature id or 'models': scroll there (from the picker's "Get it")
  mobileMode,
  onMobileMode,
  webStatus, // web search (Settings → Internet), PC only
}) {
  const [s, setS] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    getSettings().then(setS)
  }, [])

  // Scroll to (and briefly highlight) the feature the user came for.
  useEffect(() => {
    if (!focus) return undefined
    const el = document.getElementById(focus === 'models' ? 'models' : `feature-${focus}`)
    if (!el) return undefined
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('flash')
    const t = setTimeout(() => el.classList.remove('flash'), 1800)
    return () => clearTimeout(t)
  }, [focus])

  async function change(kind) {
    const dir = await pickFolder(
      {
        chats: 'Where should chats be saved?',
        files: 'Where should attached files be kept?',
      }[kind] || 'Where should generated images be saved?'
    )
    if (!dir) return
    setBusy(true)
    setMsg('')
    try {
      if (kind === 'chats') {
        setS(await setChatsDir(dir))
        await onChatsMoved()
        setMsg('Chats now save to the new folder. Existing chats were copied there; the old copies were left in place.')
      } else if (kind === 'files') {
        setS(await setFilesDir(dir))
        setMsg('New attachments will be kept in the new folder. Earlier ones stay where they are and still open.')
      } else {
        setS(await setImagesDir(dir))
        setMsg('Generated images will save to the new folder.')
      }
    } catch (e) {
      setMsg('Could not use that folder: ' + (e.message || e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Settings</h1>
      </div>

      <section className="card settings-section">
        <h3>Profile</h3>
        <label>
          Your name <span className="dim">(used in the greeting)</span>
          <input value={name} onChange={(e) => onName(e.target.value)} placeholder="Name" />
        </label>
      </section>

      {!isRemote && (
        <section className="card settings-section">
          <h3>Mobile mode</h3>
          <MobileModeSwitch on={mobileMode} onChange={onMobileMode} tip="top" />
          <p className="dim small">
            Use Unix from your phone or MacBook Neo while this PC does the work. Chat on this PC is paused while
            Mobile mode is on. It stays on when you restart Unix; closing Unix stops it.
          </p>
        </section>
      )}

      <Appearance />

      <ThisPC hw={hw} onRescan={onRescan} />

      <Models
        hw={hw}
        states={states}
        installed={installed}
        foundUnknown={foundUnknown}
        engine={engine}
        comfyStatus={comfyStatus}
        appSettings={appSettings}
        onAppSettings={onAppSettings}
        onModelsChanged={onModelsChanged}
      />

      <VoiceSettings prefs={voicePrefs} onPrefs={onVoicePrefs} ttsReady={ttsReady} sttReady={sttReady} />

      {isDesktop && <InternetSettings status={webStatus} />}

      {/* Folders are chosen on the PC; a phone in Mobile mode uses the PC's. */}
      {!isRemote && (
        <section className="card settings-section">
          <h3>Storage</h3>
          {!isDesktop && (
            <p className="notice">
              You are running in the browser (<code>npm run dev</code>), so chats are kept in this browser's storage.
              Folder choices are available in the desktop app.
            </p>
          )}
          <FolderRow
            label="Chats & projects"
            hint="Each chat is saved as its own .json file. Pick a large drive if you keep a lot of history."
            path={s?.chatsDir}
            disabled={!isDesktop || busy}
            onChange={() => change('chats')}
          />
          <FolderRow
            label="Generated images"
            hint="Where image generation saves its output, once image generation is added."
            path={s?.imagesDir}
            disabled={!isDesktop || busy}
            onChange={() => change('images')}
          />
          <FolderRow
            label="Attached files"
            hint="Copies of the files and photos you add to chats. The originals are never changed. Deleting a chat deletes its copies."
            path={s?.filesDir}
            disabled={!isDesktop || busy}
            onChange={() => change('files')}
          />
          {msg && <p className="dim small">{msg}</p>}
        </section>
      )}

      {isDesktop && !isRemote && <BackupSettings onRestored={onChatsMoved} />}

      <About />
    </div>
  )
}

// Voice: which Kokoro voice reads replies, how fast, and whether replies are read automatically.
function VoiceSettings({ prefs, onPrefs, ttsReady, sttReady }) {
  if (!prefs) return null
  return (
    <section className="card settings-section" id="voice">
      <h3>Voice</h3>
      {!ttsReady && !sttReady && (
        <p className="dim small">
          Download <strong>Speech to text</strong> and/or <strong>Text to speech</strong> in Models above to talk to Unix
          and have it read replies out loud. Both run on the processor, not the graphics card.
        </p>
      )}
      {sttReady && (
        <p className="dim small">
          Speech to text is ready: click the microphone in the message box, speak, then click it again (up to 30
          seconds).
        </p>
      )}
      {ttsReady && (
        <div className="voice-grid">
          <label>
            Voice
            <select value={prefs.sid} onChange={(e) => onPrefs({ sid: Number(e.target.value) })}>
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Speed
            <select value={prefs.speed} onChange={(e) => onPrefs({ speed: Number(e.target.value) })}>
              {[0.8, 0.9, 1, 1.1, 1.25, 1.5].map((x) => (
                <option key={x} value={x}>
                  {x}×
                </option>
              ))}
            </select>
          </label>
          <button
            className="ghost"
            onClick={() =>
              speak('Hi! This is how I sound when I read replies out loud.', { key: 'sample', sid: prefs.sid, speed: prefs.speed })
            }
          >
            Play sample
          </button>
          <button className="ghost" onClick={() => stopSpeaking()}>
            Stop
          </button>
          <label className="check">
            <input type="checkbox" checked={!!prefs.autoRead} onChange={(e) => onPrefs({ autoRead: e.target.checked })} />
            Read replies out loud automatically
          </label>
        </div>
      )}
    </section>
  )
}

// "Check for updates": only runs when clicked. An update replaces the whole app (interface and engine
// management); downloaded engines, models, chats and settings are kept. On a phone in Mobile mode it updates Unix
// on the PC: Mobile mode is saved as on, so it comes back after the restart at the same address, and this page
// waits for it and reloads (RestartWatch).
function UpdateBox() {
  const api = window.unixAPI || remote
  const [s, setS] = useState({ state: 'idle' })
  const [restart, setRestart] = useState(null) // phone: { from: version, at: ms } after "Restart and update"
  useEffect(() => {
    if (!api) return undefined
    api.updateStatus().then((x) => x?.state && setS(x))
    return api.onUpdateStatus((x) => x?.state && setS(x))
  }, [])
  if (!api) return null
  if (restart) return <RestartWatch from={restart.from} at={restart.at} />
  const mb = s.bytes ? ` of ${Math.round(s.bytes / 1e6)} MB` : ''
  const install = async () => {
    const r = await api.installUpdate()
    if (isRemote && r?.ok !== false) setRestart({ from: s.current, at: Date.now() })
    else if (r?.ok === false) setS((x) => ({ ...x, state: 'error', error: r.error }))
  }
  return (
    <div className="update-box">
      <div className="update-row">
        {s.state === 'idle' && (
          <span className="dim small">
            {isRemote ? `Unix ${s.current ? `v${s.current} ` : ''}on the PC. ` : ''}Updates are only checked when you click the button.
          </span>
        )}
        {s.state === 'checking' && <span className="small">Checking GitHub for a newer version…</span>}
        {s.state === 'latest' && <span className="small ok-text">{isRemote ? 'The PC has' : 'You have'} the latest version{s.current ? ` (${s.current})` : ''}.</span>}
        {s.state === 'dev' && <span className="dim small">Updates work in the installed app, not in development mode.</span>}
        {s.state === 'available' && (
          <span className="small">
            <strong>Version {s.version} is available</strong> ({isRemote ? 'the PC has' : 'you have'} {s.current}).
          </span>
        )}
        {s.state === 'downloading' && <span className="small">{isRemote ? 'The PC is downloading' : 'Downloading'} the update… {s.percent || 0}%{mb}</span>}
        {s.state === 'ready' && <span className="small ok-text">The update is ready to install.</span>}
        {s.state === 'installing' && <span className="small">Installing the update…</span>}
        {s.state === 'error' && <span className="small bad">{s.error}</span>}

        <span className="update-actions">
          {['idle', 'latest', 'error', 'dev'].includes(s.state) && (
            <button className="ghost small-btn" onClick={() => api.checkForUpdates()}>
              Check for updates
            </button>
          )}
          {s.state === 'available' && (
            <button className="primary small-btn" onClick={() => api.downloadUpdate()}>
              Download update
            </button>
          )}
          {s.state === 'ready' && (
            <button className="primary small-btn" onClick={install}>
              Restart and update
            </button>
          )}
          {s.state === 'error' && (
            <button className="ghost small-btn" onClick={() => api.openReleasesPage()}>
              Open releases page
            </button>
          )}
        </span>
      </div>
      {s.state === 'downloading' && (
        <div className="bar">
          <div className="bar-fill" style={{ width: `${s.percent || 0}%` }} />
        </div>
      )}
      {(s.state === 'available' || s.state === 'ready') && s.notes && <pre className="update-notes">{s.notes}</pre>}
      {s.state === 'ready' && (
        <div className="dim small">
          {isRemote
            ? 'Unix on the PC will close, install the update and open again, with Mobile mode still on. This page waits and reconnects by itself, usually within a minute or two. Your models, chats and settings are kept.'
            : 'Unix will close, install the update and open again. Your models, chats and settings are kept.'}
        </div>
      )}
    </div>
  )
}

// Phone, after "Restart and update": asks the PC every few seconds. Unix is gone while it installs, then answers
// again with the new version: reload, so the phone gets the new interface too.
function RestartWatch({ from, at }) {
  const [phase, setPhase] = useState('closing') // closing | installing | same | slow
  useEffect(() => {
    let live = true
    let wasDown = false
    const tick = async () => {
      const st = await remote.updateStatus().catch(() => null)
      if (!live) return
      const up = !!st?.current
      if (!up) {
        wasDown = true
        setPhase(Date.now() - at > 4 * 60 * 1000 ? 'slow' : 'installing')
      } else if (st.current !== from) {
        location.reload()
        return
      } else if (wasDown || Date.now() - at > 45 * 1000) {
        setPhase('same') // back (or never left) on the old version
      }
      timer = setTimeout(tick, 3000)
    }
    let timer = setTimeout(tick, 2500)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [from, at])
  return (
    <div className="update-box">
      {phase === 'closing' && <span className="small">Closing Unix on the PC…</span>}
      {phase === 'installing' && (
        <>
          <span className="small">Installing the update on the PC… This page reloads by itself when Unix is back.</span>
          <div className="bar">
            <div className="bar-fill indeterminate" style={{ width: '30%' }} />
          </div>
        </>
      )}
      {phase === 'slow' && (
        <span className="small bad">
          Unix hasn’t come back yet. It may still be installing, or Windows may have stopped it. If it doesn’t come
          back soon, open Unix on the PC. This page keeps checking.
        </span>
      )}
      {phase === 'same' && (
        <span className="small bad">
          Unix on the PC is back but didn’t update. Windows may have blocked the installer (Smart App Control). Update
          it on the PC instead: download the newest installer from the releases page.
        </span>
      )}
    </div>
  )
}

// App version and the licences of the software Unix downloads.
function About() {
  const [about, setAbout] = useState(null)
  const [open, setOpen] = useState(null)
  useEffect(() => {
    if (window.unixAPI) window.unixAPI.getAbout().then(setAbout)
  }, [])
  return (
    <section className="card settings-section">
      <h3>About</h3>
      <p className="small">
        Unix {about ? `v${about.version}` : ''} · runs AI models on this PC. Nothing you type leaves it, except the
        search words the AI writes when web search is on.
      </p>
      <UpdateBox />
      <p className="dim small">
        Models are downloaded from Hugging Face and the Ollama library; each model's licence is linked in the Models
        section above. Unix uses Ollama to run them:
      </p>
      {about?.licenses.map((l) => (
        <div key={l.name} className="license">
          <button className="ghost small-btn" onClick={() => setOpen(open === l.name ? null : l.name)}>
            {open === l.name ? 'Hide' : 'Show'} {l.name} licence
          </button>{' '}
          <a className="small" href={l.url} target="_blank" rel="noreferrer">
            {l.url}
          </a>
          {open === l.name && <pre className="engine-log">{l.text}</pre>}
        </div>
      ))}
    </section>
  )
}

function FolderRow({ label, hint, path, disabled, onChange }) {
  return (
    <div className="folder-row">
      <div>
        <div className="folder-label">{label}</div>
        <div className="dim small">{hint}</div>
        <code className="folder-path">{path || 'Browser storage'}</code>
      </div>
      <div className="folder-actions">
        {path && (
          <button className="ghost" onClick={() => openFolder(path)}>
            <FolderIcon width={15} height={15} /> Open
          </button>
        )}
        <button className="ghost" disabled={disabled} onClick={onChange}>
          Change…
        </button>
      </div>
    </div>
  )
}

// Color theme picker with a Light/Dark switch for the selected theme (each theme remembers its own mode),
// and the theme's GIFs (theme-gifs/<theme>/{inchat,outchat}, shared by both modes).
function Appearance() {
  const { theme, mode } = useThemeState()
  const gifs = useGifPrefs()
  const current = THEMES.find((t) => t.id === theme)
  const themeName = current?.name
  return (
    <section className="card settings-section">
      <h3>Appearance</h3>
      <div className="theme-mode-row">
        <div className="segmented" role="radiogroup" aria-label="Light or dark mode">
          {[
            ['light', '☀ Light'],
            ['dark', '☾ Dark'],
          ].map(([m, label]) => (
            <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => applyTheme(theme, m)}>
              {label}
            </button>
          ))}
        </div>
        <span className="dim small">
          {themeName} is {current?.defaultMode} by default. Each theme remembers its own choice.
        </span>
      </div>
      <div className="theme-grid">
        {THEMES.map((t) => (
          <button key={t.id} className={`theme-card ${theme === t.id ? 'on' : ''}`} onClick={() => applyTheme(t.id)}>
            <span className="theme-swatches">
              {t.modes[t.id === theme ? mode : savedMode(t.id)].swatches.map((c) => (
                <span key={c} style={{ background: c }} />
              ))}
            </span>
            <span className="theme-name">
              {t.name}
              {theme === t.id && <span className="ok-text">✓</span>}
            </span>
            <span className="dim small">{t.description}</span>
          </button>
        ))}
      </div>
      <div className="gif-settings">
        <h4>Theme GIFs</h4>
        <label className="check">
          <input type="checkbox" checked={gifs.inchat} onChange={(e) => setGifPrefs({ inchat: e.target.checked })} />
          In-chat GIFs <span className="dim">(reactions under replies, and on the new-chat screen)</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={gifs.outchat} onChange={(e) => setGifPrefs({ outchat: e.target.checked })} />
          Out-chat GIFs <span className="dim">(in the sidebar, above Settings)</span>
        </label>
        {isDesktop && (
          <div className="gif-folder">
            <button className="ghost" onClick={() => openThemeGifs(theme)}>
              Open GIF folder
            </button>
            <span className="dim small">
              {themeName}'s GIFs live in <code>theme-gifs\{theme}</code> next to your images folder. Put GIFs in{' '}
              <code>inchat</code> or <code>outchat</code>; words in the file name (sad, morning, workout…) decide when
              they show up, random names fit anywhere.
            </span>
          </div>
        )}
      </div>
    </section>
  )
}

// Hardware scan results.
function ThisPC({ hw, onRescan }) {
  const [scanning, setScanning] = useState(false)
  async function rescan() {
    setScanning(true)
    try {
      await onRescan()
    } finally {
      setScanning(false)
    }
  }
  return (
    <section className="card settings-section">
      <div className="settings-head">
        <h3>This PC</h3>
        {isDesktop && (
          <button className="ghost" disabled={scanning} onClick={rescan} title="After a GPU or RAM upgrade">
            {scanning ? 'Scanning…' : 'Re-scan hardware'}
          </button>
        )}
      </div>
      {!isDesktop ? (
        <p className="notice">Hardware scanning is available in the desktop app. Every model is offered here.</p>
      ) : !hw ? (
        <p className="dim small">Scanning…</p>
      ) : (
        <dl className="hw-list">
          <dt>Graphics card</dt>
          <dd>{hw.gpu ? `${hw.gpu.name} · ${Math.round(hw.gpu.vramGb)} GB` : 'None usable for AI (models run on the CPU)'}</dd>
          <dt>Memory</dt>
          <dd>{Math.round(hw.ramGb)} GB</dd>
          <dt>Processor</dt>
          <dd>
            {hw.cpu.model} · {hw.cpu.threads} threads
          </dd>
        </dl>
      )}
      {hw?.warnings?.map((w) => (
        <p key={w} className="notice">
          {w}
        </p>
      ))}
    </section>
  )
}

// Settings → Models: per-feature download/remove/change, other models, models folder, engine.
function Models({ hw, states, installed, foundUnknown = [], engine, comfyStatus, appSettings, onAppSettings, onModelsChanged }) {
  const [info, setInfo] = useState(null) // { dir, shared, freeGb }
  const [confirm, setConfirm] = useState(null) // model name being removed
  const [msg, setMsg] = useState('')
  const [move, setMove] = useState(null) // { dir, step: 'ask' | 'copying' | 'done', completed, total, oldDir, error }

  const reloadInfo = () => modelsInfo().then(setInfo)
  useEffect(() => {
    reloadInfo()
  }, [installed])
  useEffect(() => {
    return onMoveProgress((p) => setMove((m) => (m ? { ...m, ...p } : m)))
  }, [])

  const cap = capacity(hw)
  const installedNames = useMemo(() => new Set(installed.map((m) => lower(m.name))), [installed])
  const usedGb = info?.usedGb ?? installed.reduce((n, m) => n + m.size, 0) / 1e9
  const others = installed.filter((m) => !states.some((s) => lower(s.installedEntry?.model) === lower(m.name)))
  const featuresUsing = (model) =>
    states.filter((s) => lower(s.installedEntry?.model) === lower(model)).map((s) => s.feature.label)

  if (!isDesktop) {
    return (
      <section className="card settings-section" id="models">
        <h3>Models</h3>
        <p className="notice">Downloading and removing models is available in the desktop app.</p>
      </section>
    )
  }

  async function choose(featureId, modelId) {
    const next = await updateSettings({ features: { ...(appSettings?.features || {}), [featureId]: modelId } })
    if (next) onAppSettings(next)
  }

  async function download(s) {
    // An opt-in feature (Experimental) shows its warning before anything is downloaded.
    if (s.feature.optIn && !window.confirm(`${s.feature.label}\n\n${s.feature.warning}\n\nDownload it?`)) return
    setMsg('')
    if (appSettings?.features?.[s.feature.id] !== s.entry.id) await choose(s.feature.id, s.entry.id)
    await startPull([s.entry.model])
  }

  async function remove(model) {
    setConfirm(null)
    setMsg('')
    const r = await deleteModel(model)
    if (!r.ok) setMsg(`Could not remove ${shortName(model)}: ${r.error}`)
    await onModelsChanged()
  }

  async function changeFolder() {
    const dir = await pickFolder('Where should Unix keep its models?')
    if (dir) setMove({ dir, step: 'ask' })
  }

  async function doMove(copy) {
    setMove((m) => ({ ...m, step: copy ? 'copying' : 'switching', completed: 0, total: 0, error: null }))
    const r = await moveModels(move.dir, copy)
    if (!r.ok) {
      setMove((m) => ({ ...m, step: 'ask', error: r.error }))
      return
    }
    setMove((m) => ({ ...m, step: 'done', oldDir: r.oldDir }))
    const next = await updateSettings({})
    if (next) onAppSettings(next)
    reloadInfo()
  }

  async function deleteOld() {
    const r = await deleteModelsFolder(move.oldDir)
    setMove((m) => ({ ...m, oldDir: null, deleted: r.ok, error: r.ok ? null : r.error }))
  }

  return (
    <section className="card settings-section" id="models">
      <h3>Models</h3>
      <p className="dim small">
        Pick which features you want. Each one uses the model that fits this PC best; you can switch to another.
      </p>

      <table className="feature-table">
        <tbody>
          {states.map((s) => {
            const f = s.feature
            const e = s.entry
            const options = s.options.filter((m) => m.found || fits(m, cap) || installedNames.has(lower(m.model)))
            const noSpace = e?.sizeGb && info?.freeGb != null && info.freeGb < (e.installGb || e.sizeGb) + SPACE_MARGIN_GB
            const pct = s.download?.total ? Math.round((s.download.completed / s.download.total) * 100) : 0
            const removing = confirm && e && lower(confirm) === lower(e.model) && s.state === 'installed'
            return (
              <tr key={f.id} id={`feature-${f.id}`}>
                <td>
                  <div className="folder-label">{f.label}</div>
                  <div className="dim small">{f.description}</div>
                  {e?.bestFor && <div className="small best-for">{e.bestFor}</div>}
                  {f.optIn && s.state === 'installed' && <div className="small bad">{f.warning}</div>}
                </td>
                <td>
                  {e ? (
                    <>
                      {f.available && options.length > 1 && s.state !== 'downloading' ? (
                        <select className="model-choice" value={e.id} onChange={(ev) => choose(f.id, ev.target.value)}>
                          {options.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} · {m.sizeGb} GB
                              {m.id === s.recommended?.id ? ' (recommended)' : ''}
                              {installedNames.has(lower(m.model)) || s.installedOptions.some((x) => x.id === m.id) ? ' (installed)' : ''}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span>{e.name}</span>
                      )}
                      {f.available && !e.verified && <span className="tag">Experimental</span>}
                      <div className="dim small">
                        {e.sizeGb ? `${e.sizeGb} GB` : ''}
                        {e.note ? `${e.sizeGb ? ' · ' : ''}${e.note}` : ''}
                        {e.license && (
                          <>
                            {' · '}
                            <a href={e.licenseUrl} target="_blank" rel="noreferrer">
                              {e.license} licence
                            </a>
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <span className="dim">—</span>
                  )}
                </td>
                <td className="actions-cell">
                  <div className="feature-actions">
                    <span className={`pill state-${s.state}`}>
                      {s.state === 'downloading' ? `Downloading ${pct}%` : STATE_LABELS[s.state]}
                    </span>
                    {s.reason && <div className="dim small reason">{s.reason}</div>}

                    {s.state === 'installed' &&
                      (removing ? (
                        <RemoveConfirm
                          label={e.name}
                          sizeGb={e.sizeGb}
                          usedBy={featuresUsing(e.model)}
                          shared={info?.shared}
                          onYes={() => remove(e.model)}
                          onNo={() => setConfirm(null)}
                        />
                      ) : (
                        <button className="ghost small-btn" onClick={() => setConfirm(e.model)}>
                          Remove
                        </button>
                      ))}
                    {s.state === 'not-installed' && (
                      <>
                        <button className="primary small-btn" disabled={noSpace} onClick={() => download(s)}>
                          Download {e.sizeGb} GB
                        </button>
                        {noSpace && <div className="small bad">Not enough free space ({info.freeGb} GB).</div>}
                      </>
                    )}
                    {s.state === 'downloading' && (
                      <>
                        <div className="bar">
                          <div className="bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="dim small">
                          {/* Split models (Experimental) report named steps after the download. */}
                          {s.download.status && !/^(Downloading|Starting)/.test(s.download.status) ? `${s.download.status} · ` : ''}
                          {s.download.total ? `${gb(s.download.completed)} / ${gb(s.download.total)} GB` : 'Starting…'}
                        </div>
                        <button className="ghost small-btn" onClick={() => cancelPull(e.model)}>
                          Cancel
                        </button>
                      </>
                    )}
                    {s.state === 'incomplete' && (
                      <>
                        {s.download?.error && <div className="small bad">{s.download.error}</div>}
                        <button className="primary small-btn" onClick={() => startPull([e.model])}>
                          Resume
                        </button>
                        <button className="ghost small-btn" onClick={() => forgetPull(e.model)}>
                          Cancel download
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {msg && <p className="notice">{msg}</p>}

      {others.length > 0 && (
        <>
          <h3>Other installed models</h3>
          <p className="dim small">Models on this PC that no feature is using.</p>
          {others.map((m) =>
            lower(confirm) === lower(m.name) ? (
              <RemoveConfirm
                key={m.name}
                label={shortName(m.name)}
                sizeGb={gb(m.size)}
                usedBy={[]}
                shared={info?.shared}
                onYes={() => remove(m.name)}
                onNo={() => setConfirm(null)}
              />
            ) : (
              <div key={m.name} className="other-model">
                <span>{shortName(m.name)}</span>
                <span className="dim small">{gb(m.size)} GB</span>
                <button className="ghost small-btn" onClick={() => setConfirm(m.name)}>
                  Remove
                </button>
              </div>
            )
          )}
        </>
      )}

      {foundUnknown.length > 0 && (
        <>
          <h3>Found in the models folder, but not usable yet</h3>
          {foundUnknown.map((m) => (
            <div key={m.name} className="found-model">
              <div>
                {m.name} <span className="dim small">{m.sizeGb} GB</span>
              </div>
              <div className="dim small">{m.reason}</div>
            </div>
          ))}
        </>
      )}

      <h3>Models folder</h3>
      <div className="folder-row">
        <div>
          <div className="dim small">
            Models use {usedGb.toFixed(1)} GB
            {info?.freeGb != null && ` · ${info.freeGb.toFixed(1)} GB free on this drive`}
          </div>
          <code className="folder-path">{info?.dir || '…'}</code>
          {info?.shared && (
            <div className="dim small">
              Shared with your other Ollama install (for example the one Cline uses). Removing a model here removes it
              there too.
            </div>
          )}
        </div>
        <div className="folder-actions">
          {info?.dir && (
            <button className="ghost" onClick={() => openFolder(info.dir)}>
              <FolderIcon width={15} height={15} /> Open
            </button>
          )}
          <button className="ghost" disabled={!!move && move.step !== 'done'} onClick={changeFolder}>
            Change…
          </button>
        </div>
      </div>
      {move && <MoveBox move={move} usedGb={usedGb} onMove={doMove} onDeleteOld={deleteOld} onClose={() => setMove(null)} />}

      <h3>AI engine</h3>
      <div className="folder-row">
        <div className="small">
          Ollama {engine?.version || ''} ·{' '}
          <span className={engine?.state === 'ready' ? 'ok-text' : 'dim'}>
            {engine?.state === 'ready' ? 'running' : engine?.state}
          </span>{' '}
          · <span className="dim">{engine?.url}</span>
          <div className="dim small">Starts with Unix and stops when you close it.</div>
        </div>
        <div className="folder-actions">
          <button className="ghost" onClick={() => openEngineLog()}>
            Open log
          </button>
          <button className="ghost" onClick={() => restartEngine()}>
            Restart
          </button>
        </div>
      </div>
      <div className="folder-row">
        <div className="small">
          ComfyUI {comfyStatus?.version || ''} ·{' '}
          <span className={comfyStatus?.state === 'ready' ? 'ok-text' : comfyStatus?.state === 'error' ? 'bad' : 'dim'}>
            {comfyStatus?.state === 'ready' ? 'running' : comfyStatus?.state === 'stopped' ? 'not running' : comfyStatus?.state}
          </span>
          {comfyStatus?.state === 'error' && <div className="small bad">{comfyStatus.error}</div>}
          <div className="dim small">
            Makes images and videos. Starts the first time you generate something and stops when you close Unix.
          </div>
        </div>
        <div className="folder-actions">
          <button className="ghost" onClick={() => openComfyLog()}>
            Open log
          </button>
        </div>
      </div>
    </section>
  )
}

function RemoveConfirm({ label, sizeGb, usedBy, shared, onYes, onNo }) {
  return (
    <div className="confirm">
      <div>
        Remove <strong>{label}</strong>? This frees about {sizeGb} GB.
        {usedBy.length > 1 && <div className="small">It is used by {usedBy.join(' and ')}.</div>}
        {shared && <div className="small">This folder is shared with your other Ollama install, so it will be removed there too.</div>}
      </div>
      <div className="confirm-actions">
        <button className="danger small-btn" onClick={onYes}>
          Remove
        </button>
        <button className="ghost small-btn" onClick={onNo}>
          Keep
        </button>
      </div>
    </div>
  )
}

function MoveBox({ move, usedGb, onMove, onDeleteOld, onClose }) {
  const pct = move.total ? Math.round((move.completed / move.total) * 100) : 0
  return (
    <div className="confirm move-box">
      {move.step === 'ask' && (
        <>
          <div>
            Use <code>{move.dir}</code> for models?
            <div className="dim small">
              Copying keeps everything you have (about {usedGb.toFixed(1)} GB). Using the folder as is means models
              that aren't there will show as not installed, and you can download them again.
            </div>
            {move.error && <div className="small bad">{move.error}</div>}
          </div>
          <div className="confirm-actions">
            <button className="primary small-btn" onClick={() => onMove(true)}>
              Copy my models there
            </button>
            <button className="ghost small-btn" onClick={() => onMove(false)}>
              Use it as is
            </button>
            <button className="ghost small-btn" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
      {(move.step === 'copying' || move.step === 'switching') && (
        <div style={{ flex: 1 }}>
          {move.step === 'copying' ? `Copying models… ${gb(move.completed || 0)} / ${gb(move.total || 0)} GB` : 'Switching…'}
          <div className="bar">
            <div className="bar-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
      {move.step === 'done' && (
        <>
          <div>
            Models now load from <code>{move.dir}</code>.
            {move.deleted && <div className="small">The old copy was deleted.</div>}
            {move.error && <div className="small bad">{move.error}</div>}
          </div>
          <div className="confirm-actions">
            {move.oldDir && (
              <button className="danger small-btn" onClick={onDeleteOld}>
                Delete the old copy
              </button>
            )}
            <button className="ghost small-btn" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      )}
    </div>
  )
}
