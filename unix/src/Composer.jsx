import { useEffect, useRef, useState } from 'react'
import { ArrowUpIcon, StopIcon, FolderIcon, MicIcon, GlobeIcon } from './Icons.jsx'
import { startRecording, MAX_RECORD_SECONDS } from './speech.js'
import { isRemote } from './storage.js'
import { usePendingFiles, useFileDrop, AttachButton, PendingFiles } from './Attachments.jsx'

export function shortName(name) {
  return name.replace(/^hf\.co\/[^/]+\//, '').replace(/-GGUF/i, '')
}

// Message box with the project + model pickers underneath (like the home screen in the reference).
export default function Composer({
  placeholder,
  status,
  onSend,
  onStop,
  model,
  featureId, // the feature the model was picked for (several features can share one model)
  onModel, // (modelName, featureId | null)
  installed,
  features, // per-feature states from modelState.js
  modelsLoaded, // false until the engine has listed its models
  mediaKind, // 'image' | 'video' when an image/video feature is selected
  mediaOpts, // { aspect, seconds }
  onMediaOpts,
  onGetModel, // (featureId) → open Settings → Models at that feature
  sttReady, // speech-to-text model downloaded → show the microphone button
  onError,
  projects,
  projectId,
  onProject, // null = project is fixed for this chat
  folder, // the working folder button (src/ChatFolder.jsx), for chats outside a project
  autoFocus,
  webAvailable, // show the globe (desktop app or phone, text models)
  web, // web search on for this chat
  onWeb, // (on) → turn it on/off
  attachAvailable, // paperclip, drag and drop, paste (text models)
}) {
  const [text, setText] = useState('')
  const ref = useRef(null)
  // While this chat is answering you can keep typing: the message waits behind the reply (App.jsx).
  const busy = status === 'loading'
  const pending = usePendingFiles({ onError })
  const dropping = useFileDrop(pending.add, !!attachAvailable)

  // Grow with content up to a cap.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 280) + 'px'
  }, [text])

  // Dictation: click to start, click again (or wait MAX_RECORD_SECONDS) to transcribe into the box.
  const [mic, setMic] = useState('idle') // idle | recording | transcribing
  const [level, setLevel] = useState(0)
  const recRef = useRef(null)
  async function toggleMic() {
    if (mic === 'transcribing') return
    if (mic === 'recording') return finishRecording()
    try {
      recRef.current = await startRecording({ onLevel: setLevel, onAutoStop: finishRecording })
      setMic('recording')
    } catch (e) {
      onError?.('Could not use the microphone: ' + (e.message || e) + ' (check Windows Settings → Privacy → Microphone).')
    }
  }
  async function finishRecording() {
    const rec = recRef.current
    if (!rec) return
    recRef.current = null
    setMic('transcribing')
    setLevel(0)
    try {
      const said = await rec.stop()
      if (said) setText((t) => (t.trim() ? `${t.trimEnd()} ${said}` : said))
      ref.current?.focus()
    } catch (e) {
      onError?.(String(e.message || e))
    } finally {
      setMic('idle')
    }
  }
  useEffect(() => {
    return () => recRef.current?.cancel()
  }, [])

  const files = attachAvailable ? pending.ready : []
  const canSend = !busy && !pending.uploading && (!!text.trim() || files.length > 0)
  function submit() {
    if (!canSend) return
    if (onSend(text.trim(), files) !== false) {
      setText('')
      pending.clear()
    }
  }
  // Pasting a screenshot or copied files attaches them. Copied text (which Word/Excel may also offer as a
  // picture) stays text.
  function onPaste(e) {
    if (!attachAvailable) return
    const cd = e.clipboardData
    if (!cd?.files?.length || cd.getData('text/plain')) return
    e.preventDefault()
    pending.add(cd.files)
  }

  const project = projects.find((p) => p.id === projectId)

  return (
    <div className="composer-wrap">
      <div className={`composer ${dropping ? 'dropping' : ''}`}>
        {attachAvailable && <PendingFiles items={pending.items} onRemove={pending.remove} />}
        {dropping && <div className="drop-hint">Drop files to attach them</div>}
        <textarea
          ref={ref}
          autoFocus={autoFocus}
          rows={2}
          value={text}
          placeholder={placeholder}
          onPaste={onPaste}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="composer-row">
          <div className="composer-left">
            {attachAvailable && <AttachButton onFiles={pending.add} />}
            {folder}
            {mediaKind && (
              <>
                <label className="chip-select" title="Shape">
                  <select value={mediaOpts?.aspect || 'square'} onChange={(e) => onMediaOpts({ aspect: e.target.value })}>
                    <option value="square">Square</option>
                    <option value="wide">Wide</option>
                    <option value="tall">Tall</option>
                  </select>
                </label>
                {mediaKind === 'video' && (
                  <label className="chip-select" title="Length">
                    <select value={mediaOpts?.seconds || 3} onChange={(e) => onMediaOpts({ seconds: Number(e.target.value) })}>
                      <option value={2}>2 s</option>
                      <option value={3}>3 s</option>
                      <option value={5}>5 s</option>
                    </select>
                  </label>
                )}
              </>
            )}
            {onProject ? (
              <label className="chip-select" title="Save this chat into a project">
                <FolderIcon width={15} height={15} />
                <select value={projectId || ''} onChange={(e) => onProject(e.target.value || null)}>
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              project && (
                <span className="chip" title={project.name}>
                  <FolderIcon width={15} height={15} /> <span className="chip-text">{project.name}</span>
                </span>
              )
            )}
          </div>
          <div className="composer-right">
            <ModelMenu
              model={model}
              featureId={featureId}
              features={features}
              installed={installed}
              loading={!modelsLoaded}
              busy={busy}
              onModel={onModel}
              onGetModel={onGetModel}
            />
            {webAvailable && onWeb && (
              <button
                className={`globe ${web ? 'on' : ''}`}
                aria-pressed={!!web}
                title={
                  web
                    ? 'Web search is on: the AI looks things up when it needs current information. Only the search words leave this PC. Click to turn off.'
                    : 'Search the web: the AI looks things up when it needs current information. Only the search words leave this PC.'
                }
                onClick={() => onWeb(!web)}
              >
                <GlobeIcon />
              </button>
            )}
            {sttReady && (
              <button
                className={`mic ${mic}`}
                title={
                  mic === 'recording'
                    ? `Stop and transcribe (max ${MAX_RECORD_SECONDS} s)`
                    : mic === 'transcribing'
                      ? 'Transcribing…'
                      : 'Speak instead of typing'
                }
                onClick={toggleMic}
                disabled={mic === 'transcribing'}
                style={mic === 'recording' ? { boxShadow: `0 0 0 ${2 + Math.round(level * 6)}px rgba(229, 96, 106, 0.35)` } : undefined}
              >
                {mic === 'transcribing' ? <span className="spinner" /> : <MicIcon />}
              </button>
            )}
            {status === 'generating' && (
              <button className="send" title="Stop" onClick={onStop}>
                <StopIcon />
              </button>
            )}
            {(status !== 'generating' || canSend) && (
              <button
                className="send"
                title={pending.uploading ? 'Adding files…' : status === 'generating' ? 'Send after this reply (Enter)' : 'Send (Enter)'}
                onClick={submit}
                disabled={!canSend}
              >
                <ArrowUpIcon />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

const STATE_TEXT = {
  'not-installed': 'Model not installed',
  incomplete: 'Download incomplete',
  unsupported: 'Not supported on this PC',
  'coming-soon': 'Coming in a later version',
}

// Model picker: every feature with its state. Installed ones can be picked; missing ones link to Settings.
function ModelMenu({ model, featureId, features, installed, loading, busy, onModel, onGetModel }) {
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState({ up: true, max: 400 })
  const ref = useRef(null)

  // Open toward the side with more room (the composer sits mid-screen on Home, at the bottom in chats).
  function toggle() {
    if (!open && ref.current) {
      // Phone width: the menu hangs off the whole message box (styles.css), and stays clear of the menu button.
      const phone = getComputedStyle(ref.current).position === 'static'
      const anchor = (phone && ref.current.closest('.composer')) || ref.current
      const r = anchor.getBoundingClientRect()
      const above = r.top - (phone ? 60 : 16)
      const below = window.innerHeight - r.bottom - 16
      const up = above >= 420 || above >= below
      setPlace({ up, max: Math.max(200, up ? above : below) })
    }
    setOpen((o) => !o)
  }

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const lower = (s) => String(s || '').toLowerCase()
  // Image and video list every model on disk, the feature's usual one first; other features have one each.
  const rowsOf = (s) => [s.installedEntry, ...(s.installedOptions || []).filter((m) => m.id !== s.installedEntry?.id)].filter(Boolean)
  const entryOf = (s) => rowsOf(s).find((m) => lower(m.model) === lower(model))
  const uses = (s) => !!entryOf(s)
  // Prefer the feature the user picked: Coding and General chat can both be on the same model.
  const current = features.find((s) => s.feature.id === featureId && uses(s)) || features.find(uses)
  // Installed models that no feature is using (e.g. ones pulled by hand, or a feature's previous model).
  const others = installed.filter((m) => !features.some((s) => lower(s.installedEntry?.model) === lower(m.name)))
  const label = loading
    ? 'Starting…'
    : current
    ? `${current.feature.label} · ${current.feature.runtime === 'comfyui' ? entryOf(current).name : shortName(model)}`
    : model && installed.some((m) => lower(m.name) === lower(model))
      ? shortName(model)
      : 'No model installed'

  const pick = (name, feature = null) => {
    setOpen(false)
    onModel(name, feature)
  }
  const getIt = (id) => {
    setOpen(false)
    onGetModel(id)
  }

  return (
    <div className="model-menu" ref={ref}>
      <button className="model-select" disabled={busy} onClick={toggle} title="Choose a model">
        {label}
        <svg className="caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className={`model-pop ${place.up ? 'up' : 'down'}`} style={{ maxHeight: place.max }} role="menu">
          <div className="model-pop-head">Features</div>
          {features
            .filter((s) => s.feature.runtime !== 'voice')
            .map((s) => {
            const f = s.feature
            const active = current?.feature.id === f.id
            const rows = rowsOf(s).map((m) => {
              const on = active && entryOf(s)?.id === m.id
              return (
                <button key={`${f.id}:${m.id}`} className={`model-row ${on ? 'active' : ''}`} onClick={() => pick(m.model, f.id)}>
                  <span className="model-row-label">{f.label}</span>
                  <span className="model-row-sub">
                    {m.name}
                    {m.bestFor && <span className="model-row-hint">{m.bestFor}</span>}
                  </span>
                  {on && <span className="model-row-check">✓</span>}
                </button>
              )
            })
            if (s.state === 'installed') return rows
            const pct = s.download?.total ? Math.round((s.download.completed / s.download.total) * 100) : 0
            // The model chosen in Settings isn't on disk yet; others for the same feature may be.
            return [
              ...rows,
              <div key={f.id} className={`model-row off state-${s.state}`} title={s.reason || ''}>
                <span className="model-row-label">{f.label}</span>
                <span className="model-row-sub">
                  {s.state === 'downloading' ? `Downloading… ${pct}%` : STATE_TEXT[s.state]}
                  {s.reason && <span className="model-row-reason">{s.reason}</span>}
                </span>
                {/* Downloads happen on the PC, so the phone only says where. */}
                {isRemote && (s.state === 'not-installed' || s.state === 'incomplete') && (
                  <span className="dim small">Get it on the PC</span>
                )}
                {!isRemote && (s.state === 'not-installed' || s.state === 'incomplete') && (
                  <button className="get-it" onClick={() => getIt(f.id)}>
                    {s.state === 'incomplete' ? 'Resume' : 'Get it'}
                  </button>
                )}
              </div>,
            ]
          })}
          {others.length > 0 && (
            <>
              <div className="model-pop-head">Other installed models</div>
              {others.map((m) => (
                <button
                  key={m.name}
                  className={`model-row ${lower(m.name) === lower(model) ? 'active' : ''}`}
                  onClick={() => pick(m.name)}
                >
                  <span className="model-row-label">{shortName(m.name)}</span>
                  <span className="model-row-sub">{(m.size / 1e9).toFixed(1)} GB</span>
                  {lower(m.name) === lower(model) && <span className="model-row-check">✓</span>}
                </button>
              ))}
            </>
          )}
          {!isRemote && (
            <button className="model-pop-foot" onClick={() => getIt(null)}>
              Manage models…
            </button>
          )}
        </div>
      )}
    </div>
  )
}
