// First-run setup: pick features → pick the models folder → download Ollama + models.
// If the app closes while downloading, settings.setupStage === 'download' brings the user back to that step.
import { useEffect, useMemo, useRef, useState } from 'react'
import { FEATURES, MODELS, recommend, fits, capacity } from './modelState.js'
import { listModels } from './ollama.js'

const api = typeof window !== 'undefined' ? window.unixAPI : undefined
const DEFAULT_ON = ['coding', 'chat']
const RUNTIME_GB = 1.7 // Ollama download (electron/runtime.json); unpacks to the app's own folder
const SPACE_MARGIN_GB = 2
const norm = (s) => String(s || '').toLowerCase()
const gb = (bytes) => (bytes / 1e9).toFixed(1)
const modelById = (id) => MODELS.find((m) => m.id === id)

// Unique model names for the picked features (two features can share one model, e.g. Gemma 4 12B).
function pickedModels(picked) {
  const seen = new Map()
  for (const id of Object.values(picked)) {
    const m = modelById(id)
    if (m && !seen.has(norm(m.model))) seen.set(norm(m.model), m)
  }
  return [...seen.values()]
}

export default function Setup({ hw, initial, onDone }) {
  const resuming = initial?.setupStage === 'download' && initial?.features && initial?.modelsDir
  const [step, setStep] = useState(resuming ? 'download' : 'welcome')
  const [info, setInfo] = useState(null)
  const [picked, setPicked] = useState(() => (resuming ? initial.features : null))
  const [modelsDir, setModelsDir] = useState(resuming ? initial.modelsDir : null)

  useEffect(() => {
    api.getSetupInfo().then(setInfo)
  }, [])

  // Default picks once the hardware scan is in: Coding + General chat, if this PC can run them.
  useEffect(() => {
    if (picked || !hw) return
    const p = {}
    for (const id of DEFAULT_ON) {
      const m = recommend(id, hw)
      if (m && FEATURES.find((f) => f.id === id)?.available) p[id] = m.id
    }
    setPicked(p)
  }, [hw, picked])

  const steps = ['welcome', 'features', 'folder', 'download']
  return (
    <div className="setup">
      <div className="setup-box">
        <div className="setup-brand">
          <span className="logo" aria-hidden="true" /> Unix setup
          <span className="setup-steps">
            {steps.map((s) => (
              <span key={s} className={`dot ${s === step ? 'on' : ''}`} />
            ))}
          </span>
        </div>
        {step === 'welcome' && <Welcome onNext={() => setStep('features')} />}
        {step === 'features' && (
          <Features
            hw={hw}
            info={info}
            picked={picked || {}}
            setPicked={setPicked}
            onBack={() => setStep('welcome')}
            onNext={() => setStep('folder')}
          />
        )}
        {step === 'folder' && (
          <Folder
            info={info}
            picked={picked}
            modelsDir={modelsDir}
            setModelsDir={setModelsDir}
            onBack={() => setStep('features')}
            onNext={() => setStep('download')}
          />
        )}
        {step === 'download' && <Download picked={picked} modelsDir={modelsDir} onDone={onDone} />}
      </div>
    </div>
  )
}

function Welcome({ onNext }) {
  return (
    <>
      <h1>Welcome to Unix</h1>
      <p>
        Unix runs AI models on your own computer. Nothing you type leaves this PC, and after setup it works
        without an internet connection.
      </p>
      <p className="dim">
        Setup checks your hardware, lets you choose what you want to use Unix for, and downloads the models that
        will run well on this PC. Models are large (4–16 GB each), so you'll pick a folder on a drive with enough
        space.
      </p>
      <div className="setup-actions">
        <span />
        <button className="primary" onClick={onNext}>
          Get started
        </button>
      </div>
    </>
  )
}

function Features({ hw, info, picked, setPicked, onBack, onNext }) {
  const cap = capacity(hw)
  const existing = useMemo(() => new Set((info?.existing?.models || []).map(norm)), [info])
  // An opt-in feature (Experimental) shows its warning before it's ticked.
  const toggle = (id, modelId) => {
    const f = FEATURES.find((x) => x.id === id)
    if (f?.optIn && !picked[id] && !window.confirm(`${f.label}\n\n${f.warning}\n\nTurn it on?`)) return
    setPicked((p) => {
      const n = { ...p }
      if (n[id]) delete n[id]
      else n[id] = modelId
      return n
    })
  }
  const choose = (id, modelId) => setPicked((p) => ({ ...p, [id]: modelId }))
  const models = pickedModels(picked)
  const totalGb = models.filter((m) => !existing.has(norm(m.model))).reduce((s, m) => s + (m.sizeGb || 0), 0)

  return (
    <>
      <h1>What do you want to use Unix for?</h1>
      <p className="dim">Tick the features you want. You can add or remove them later in Settings.</p>

      {!hw ? (
        <p className="dim">Checking your hardware…</p>
      ) : (
        <div className="setup-pc">
          <strong>Your PC:</strong>{' '}
          {hw.gpu ? `${hw.gpu.name} (${Math.round(hw.gpu.vramGb)} GB)` : 'no graphics card usable for AI'} ·{' '}
          {Math.round(hw.ramGb)} GB memory · {hw.cpu.model}
          {hw.warnings.map((w) => (
            <div key={w} className="notice small">
              {w}
            </div>
          ))}
        </div>
      )}

      <div className="feature-cards">
        {FEATURES.map((f) => {
          const rec = recommend(f.id, hw)
          const options = MODELS.filter((m) => m.feature === f.id && fits(m, cap))
          const chosen = modelById(picked[f.id]) || rec
          const disabled = !f.available || !rec
          const on = !!picked[f.id] && !disabled
          const have = chosen && existing.has(norm(chosen.model))
          return (
            <label key={f.id} className={`feature-card ${on ? 'on' : ''} ${disabled ? 'off' : ''}`}>
              <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(f.id, rec.id)} />
              <div className="feature-body">
                <div className="feature-title">
                  {f.label}
                  {!f.available && <span className="pill">Coming in a later version</span>}
                  {f.available && !rec && <span className="pill state-unsupported">Not supported on this PC</span>}
                  {f.available && rec && have && <span className="pill state-installed">Already on this PC</span>}
                  {on && chosen && !chosen.verified && <span className="tag">Experimental</span>}
                </div>
                <div className="dim small">{f.description}</div>
                {f.available && (chosen || rec)?.bestFor && <div className="small best-for">{(chosen || rec).bestFor}</div>}
                {f.optIn && on &&<div className="small bad">{f.warning}</div>}
                {f.available && !rec && hw && <div className="small reason">{unsupportedText(f.id, hw)}</div>}
                {f.available && chosen && rec && (
                  <div className="small feature-model">
                    {options.length > 1 && on ? (
                      <select value={chosen.id} onChange={(e) => choose(f.id, e.target.value)}>
                        {options.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} · {m.sizeGb} GB{m.id === rec.id ? ' (recommended)' : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span>
                        {chosen.name} · {chosen.sizeGb} GB
                      </span>
                    )}
                    {chosen.note && <div className="dim">{chosen.note}</div>}
                    {chosen.license && (
                      <div className="dim">
                        Licence:{' '}
                        <a href={chosen.licenseUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                          {chosen.license}
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </label>
          )
        })}
      </div>

      <div className="setup-actions">
        <button className="ghost" onClick={onBack}>
          Back
        </button>
        <span className="dim small">
          {models.length} model{models.length === 1 ? '' : 's'} · {totalGb.toFixed(1)} GB to download
        </span>
        <button className="primary" disabled={!models.length || !hw} onClick={onNext}>
          Next
        </button>
      </div>
    </>
  )
}

// Short version of modelState's reason, for the setup cards.
function unsupportedText(featureId, hw) {
  const need = MODELS.filter((m) => m.feature === featureId).reduce((n, m) => Math.min(n, m.minVramGb), 99)
  if (!hw.gpu) return `Needs a graphics card with ${need} GB or more of video memory.`
  return `Needs ${need} GB or more of video memory. This PC has ${Math.round(hw.gpu.vramGb)} GB.`
}

function Folder({ info, picked, modelsDir, setModelsDir, onBack, onNext }) {
  const existing = info?.existing
  const models = pickedModels(picked)
  const reusable = existing ? models.filter((m) => existing.models.map(norm).includes(norm(m.model))) : []
  const [mode, setMode] = useState(() =>
    existing && (modelsDir === existing.dir || (!modelsDir && reusable.length)) ? 'existing' : 'new'
  )
  const [newDir, setNewDir] = useState(() => (modelsDir && modelsDir !== existing?.dir ? modelsDir : null))
  const dir = mode === 'existing' ? existing?.dir : newDir || info?.suggestedModelsDir
  const [onDisk, setOnDisk] = useState([])
  const [free, setFree] = useState(null)

  useEffect(() => {
    if (!dir) return
    setFree(null)
    api.freeDiskGb(dir).then(setFree)
    api.modelsOnDisk(dir).then((names) => setOnDisk(names.map(norm)))
  }, [dir])

  const needGb = models.filter((m) => !onDisk.includes(norm(m.model))).reduce((s, m) => s + (m.installGb || m.sizeGb || 0), 0)
  const runtimeGb = info?.runtime?.installed ? 0 : RUNTIME_GB
  // Image/video models need ComfyUI (2.1 GB download, 4.5 GB unpacked), fetched with the first such model.
  const comfyGb = models.some((m) => m.comfy) && !info?.comfyRuntime?.installed ? 2.1 : 0
  const enough = free === null || free >= needGb + SPACE_MARGIN_GB

  async function browse() {
    const d = await api.pickFolder('Where should Unix keep its models?')
    if (d) {
      setNewDir(d)
      setMode('new')
    }
  }

  return (
    <>
      <h1>Where should the models go?</h1>
      <p className="dim">Models are big files. Pick a drive with plenty of free space. You can move them later in Settings.</p>

      {existing && (
        <label className={`folder-choice ${mode === 'existing' ? 'on' : ''}`}>
          <input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} />
          <div>
            <div className="folder-label">Use the models already on this PC</div>
            <div className="dim small">
              Found {existing.models.length} model{existing.models.length === 1 ? '' : 's'} from an existing Ollama
              install
              {reusable.length > 0 && `, including ${reusable.length} you picked (no download needed)`}.
            </div>
            <code className="folder-path">{existing.dir}</code>
          </div>
        </label>
      )}
      <label className={`folder-choice ${mode === 'new' ? 'on' : ''}`}>
        <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} />
        <div>
          <div className="folder-label">{existing ? 'Use a different folder' : 'Models folder'}</div>
          <code className="folder-path">{newDir || info?.suggestedModelsDir}</code>
        </div>
        <button className="ghost" onClick={browse}>
          Change…
        </button>
      </label>

      <div className="setup-space">
        <div>
          To download: <strong>{needGb.toFixed(1)} GB</strong> of models
          {runtimeGb > 0 && <> + {runtimeGb} GB for the AI engine (Ollama)</>}
          {comfyGb > 0 && <> + {comfyGb} GB for the image engine (ComfyUI)</>}
        </div>
        <div className={enough ? 'dim' : 'bad'}>
          {free === null ? 'Checking free space…' : `Free on this drive: ${free.toFixed(1)} GB`}
          {!enough && ' — not enough space. Pick another drive or untick some features.'}
        </div>
      </div>

      <div className="setup-actions">
        <button className="ghost" onClick={onBack}>
          Back
        </button>
        <span />
        <button
          className="primary"
          disabled={!dir || !enough}
          onClick={() => {
            setModelsDir(dir)
            onNext()
          }}
        >
          Download
        </button>
      </div>
    </>
  )
}

function Download({ picked, modelsDir, onDone }) {
  const models = useMemo(() => pickedModels(picked), [picked])
  const [phase, setPhase] = useState('saving') // saving | runtime | engine | models | error
  const [error, setError] = useState('')
  const [runtime, setRuntime] = useState(null)
  const [jobs, setJobs] = useState({})
  const [already, setAlready] = useState([])
  const started = useRef(false)

  const [runtimeOk, setRuntimeOk] = useState(false)
  useEffect(() => {
    return api.onRuntimeProgress(setRuntime)
  }, [])
  useEffect(() => {
    api.pullStatus().then((s) => setJobs(s.jobs))
    return api.onPullProgress((p) => setJobs(p.jobs))
  }, [])

  async function run() {
    setError('')
    try {
      setPhase('saving')
      await api.updateSettings({ modelsDir, features: picked, setupStage: 'download' })

      setPhase('runtime')
      const r = await api.ensureRuntime()
      if (!r.ok) throw new Error(r.error)
      setRuntimeOk(true)

      setPhase('engine')
      const st = await api.startEngine()
      if (st.state !== 'ready') throw new Error(st.error || 'The AI engine did not start.')

      const installed = new Set((await listModels()).map((m) => norm(m.name)))
      setAlready(models.filter((m) => installed.has(norm(m.model))).map((m) => m.model))
      const toPull = models.filter((m) => !installed.has(norm(m.model))).map((m) => m.model)
      setPhase('models')
      if (toPull.length) await api.pullModels(toPull)
    } catch (e) {
      setError(String(e.message || e))
      setPhase('error')
    }
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    run()
  }, [])

  const rows = models.map((m) => {
    if (already.includes(m.model)) return { m, state: 'done', label: 'Already installed' }
    const j = jobs[m.model]
    if (!j) return { m, state: 'waiting', label: phase === 'models' ? 'Waiting…' : '' }
    return { m, state: j.state, job: j, label: j.state === 'error' ? j.error : j.status }
  })
  const finished =
    phase === 'models' && rows.every((r) => r.state === 'done' || r.state === 'cancelled')
  const got = rows.filter((r) => r.state === 'done').length

  async function finish() {
    const s = await api.updateSettings({ setupDone: true, setupStage: null })
    onDone(s)
  }

  return (
    <>
      <h1>{finished ? 'All set' : 'Downloading'}</h1>
      <p className="dim">
        {finished
          ? `${got} model${got === 1 ? '' : 's'} ready. You can add more any time in Settings.`
          : 'This can take a while. If you close Unix, setup continues from here next time.'}
      </p>

      <div className="dl-list">
        <DlRow
          title="AI engine (Ollama)"
          sub="Runs the models. Starts with Unix and stops when you close it."
          state={phase === 'models' ? 'done' : phase === 'error' ? 'error' : 'downloading'}
          completed={!runtimeOk && runtime?.stage === 'downloading' ? runtime.completed : undefined}
          total={!runtimeOk && runtime?.stage === 'downloading' ? runtime.total : undefined}
          label={
            phase === 'models'
              ? 'Ready'
              : phase === 'error'
                ? ''
                : phase === 'engine'
                  ? 'Starting…'
                  : runtime?.stage === 'unpacking'
                    ? 'Unpacking…'
                    : 'Checking…'
          }
        />
        {rows.map((r) => (
          <DlRow
            key={r.m.model}
            title={featureNames(picked, r.m)}
            sub={`${r.m.name} · ${r.m.sizeGb} GB`}
            state={r.state}
            completed={r.job?.completed}
            total={r.job?.total}
            label={r.label}
            onSkip={r.state === 'queued' || r.state === 'downloading' ? () => api.cancelPull(r.m.model) : null}
            onRetry={r.state === 'error' || r.state === 'cancelled' ? () => api.pullModels([r.m.model]) : null}
          />
        ))}
      </div>

      {phase === 'error' && (
        <div className="notice">
          {error}{' '}
          <button className="ghost" onClick={run}>
            Retry
          </button>
        </div>
      )}

      <div className="setup-actions">
        <span />
        <span />
        <button className="primary" disabled={!finished} onClick={finish}>
          {finished ? 'Start using Unix' : 'Please wait…'}
        </button>
      </div>
    </>
  )
}

const featureNames = (picked, m) =>
  FEATURES.filter((f) => modelById(picked[f.id])?.model === m.model)
    .map((f) => f.label)
    .join(' + ')

function DlRow({ title, sub, state, completed, total, label, onSkip, onRetry }) {
  const pct = total ? Math.min(100, Math.round((completed / total) * 100)) : state === 'done' ? 100 : 0
  return (
    <div className={`dl-row ${state}`}>
      <div className="dl-head">
        <div>
          <div className="folder-label">{title}</div>
          <div className="dim small">{sub}</div>
        </div>
        <div className="dl-side">
          <span className="dim small">
            {state === 'done'
              ? '✓ ' + (label || 'Done')
              : state === 'cancelled'
                ? 'Skipped'
                : total
                  ? `${gb(completed)} / ${gb(total)} GB · ${pct}%`
                  : label}
          </span>
          {onSkip && (
            <button className="ghost small-btn" onClick={onSkip}>
              Skip
            </button>
          )}
          {onRetry && (
            <button className="ghost small-btn" onClick={onRetry}>
              {state === 'cancelled' ? 'Download' : 'Retry'}
            </button>
          )}
        </div>
      </div>
      {state !== 'cancelled' && (
        <div className="bar">
          <div className={`bar-fill ${state === 'error' ? 'bad' : ''}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {state === 'error' && label && <div className="small bad">{label}</div>}
    </div>
  )
}
