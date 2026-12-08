// Web search in the interface: the first-use explanation (with the download), the steps and sources under a
// reply, and Settings → Internet. The searching itself is in src/webTools.js and electron/search.cjs.
import { useEffect, useState } from 'react'
import { GlobeIcon } from './Icons.jsx'
import {
  webInstall,
  webSetEnabled,
  webSetEngines,
  webRestart,
  webOpenLog,
  webRemove,
  webSearch,
} from './ollama.js'

const mb = (bytes) => `${Math.round((bytes || 0) / 1e6)} MB`

// What leaves the PC, in the same words everywhere.
const PRIVACY =
  'Only the search words the AI writes are sent to search engines (Bing, Yahoo, Brave, DuckDuckGo), from this PC with ' +
  'no account or cookies, and the AI opens the pages it reads like a normal visit. Your chat never leaves this PC.'

function InstallProgress({ install }) {
  const pct = install?.total ? Math.round((install.completed / install.total) * 100) : 0
  return (
    <div className="web-install">
      <div className="small">
        {install?.stage === 'installing' ? 'Setting up search…' : `Downloading the search engine… ${pct}%`}
      </div>
      <div className="bar">
        <div className="bar-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

// Shown the first time the globe is clicked: what search does, then the download (or just "Turn on").
export function WebIntro({ status, onClose, onReady }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const installing = !!status?.install || busy

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !installing && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [installing, onClose])

  async function go() {
    setError('')
    setBusy(true)
    try {
      const r = status?.installed ? await webSetEnabled(true) : await webInstall()
      if (r?.ok === false) setError(r.error)
      else onReady()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !installing && onClose()}>
      <div className="web-intro" role="dialog" aria-label="Search the web">
        <h2>
          <GlobeIcon width={22} height={22} /> Search the web
        </h2>
        <p>
          With the globe on, the AI can look things up when it needs current information (news, prices, versions,
          anything that changes) and read the pages before it answers. The reply shows what it searched and links to
          its sources.
        </p>
        <p className="dim small">{PRIVACY}</p>
        {!status?.installed && (
          <p className="dim small">
            Unix sets up its own private search engine on this PC first ({mb(status?.sizeBytes)}, once). No account and
            no search limits.
          </p>
        )}
        {status?.install && <InstallProgress install={status.install} />}
        {error && <p className="small bad">{error}</p>}
        <div className="form-actions">
          <button className="ghost" onClick={onClose} disabled={installing}>
            Not now
          </button>
          <button className="primary" onClick={go} disabled={installing}>
            {status?.installed ? 'Turn on web search' : installing ? 'Setting up…' : `Download and turn on`}
          </button>
        </div>
      </div>
    </div>
  )
}

// Above a reply: "Searching: …" while it works, then "Searched 2 times · read 3 pages" (click for the steps).
export function WebSteps({ web, busy }) {
  const [open, setOpen] = useState(false)
  if (!web?.steps?.length) return null
  const searches = web.steps.filter((s) => s.type === 'search').length
  const reads = web.sources?.length || 0
  const running = busy && web.steps.find((s) => s.state === 'running')
  const summary = running
    ? running.type === 'search'
      ? `Searching: ${running.label}`
      : `Reading: ${running.label}`
    : [
        `Searched ${searches === 1 ? 'once' : `${searches} times`}`,
        reads ? `read ${reads} page${reads === 1 ? '' : 's'}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
  return (
    <div className="web-activity">
      <button className="web-summary" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {running ? <span className="spinner" /> : <GlobeIcon width={14} height={14} />}
        <span>{summary}</span>
        <span className="dim">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ol className="web-steps">
          {web.steps.map((s, i) => (
            <li key={i} className={s.state}>
              {s.type === 'search' ? 'Searched' : 'Read'} <strong>{s.label}</strong>
              {s.type === 'search' && (s.kind === 'news' || (s.recency && s.recency !== 'any')) && (
                <span className="dim">
                  {' '}
                  ({[s.kind === 'news' && 'news', s.recency && s.recency !== 'any' && `past ${s.recency}`].filter(Boolean).join(', ')})
                </span>
              )}
              {s.state === 'running' && <span className="dim"> {busy ? '…' : '· stopped'}</span>}
              {s.state === 'error' && <span className="bad"> · {s.detail}</span>}
              {s.state === 'done' && s.detail && <span className="dim"> · {s.detail}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

// Under a reply: the pages it used, with their dates. Click opens the page in the browser.
export function WebSources({ web }) {
  if (!web?.sources?.length) return null
  return (
    <div className="web-sources">
      {web.sources.map((s) => (
        <a key={s.url} className="web-source" href={s.url} target="_blank" rel="noreferrer" title={`${s.title}\n${s.url}`}>
          <span className="web-source-site">{s.site}</span>
          {s.date && <span className="dim">{s.date}</span>}
        </a>
      ))}
    </div>
  )
}

const ago = (t) => {
  if (!t) return ''
  const s = Math.round((Date.now() - t) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`
}

// Settings → Internet (PC only): on/off, the search engine's state, the engines, a test search, remove.
export function InternetSettings({ status }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [test, setTest] = useState(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  if (!status) return null
  const e = status.engine || {}

  async function act(fn) {
    setBusy(true)
    setMsg('')
    try {
      const r = await fn()
      if (r?.ok === false) setMsg(r.error)
    } finally {
      setBusy(false)
    }
  }
  async function tryIt() {
    if (!q.trim()) return
    setTest({ busy: true })
    const t = Date.now()
    const r = await webSearch({ query: q.trim(), read: 0 })
    setTest({ ...r, ms: Date.now() - t })
  }
  const toggleEngine = (name, on) =>
    webSetEngines(status.engines.filter((x) => (x.name === name ? !on : !x.on)).map((x) => x.name))

  return (
    <section className="card settings-section" id="internet">
      <h3>Internet</h3>
      <p className="dim small">{PRIVACY}</p>

      {!status.installed ? (
        <>
          <p className="small">
            Web search needs Unix's private search engine on this PC ({mb(status.sizeBytes)}, downloaded once).
          </p>
          {status.install ? (
            <InstallProgress install={status.install} />
          ) : (
            <button className="primary" disabled={busy} onClick={() => act(webInstall)}>
              Download and turn on web search
            </button>
          )}
        </>
      ) : (
        <>
          <label className="check">
            <input type="checkbox" checked={status.enabled} disabled={busy} onChange={(ev) => act(() => webSetEnabled(ev.target.checked))} />
            Web search <span className="dim">(the globe in the message box; off = nothing is sent to the internet)</span>
          </label>

          {status.enabled && (
            <div className="web-engine-row">
              <span className={`pill ${e.state === 'ready' ? 'ok' : e.state === 'error' ? 'bad' : 'warn'}`}>
                {e.state === 'ready' ? 'Ready' : e.state === 'error' ? 'Not running' : e.state === 'stopped' ? 'Starting with the first search' : 'Starting…'}
              </span>
              {e.error && <span className="small bad">{e.error}</span>}
              <span className="update-actions">
                <button className="ghost small-btn" disabled={busy} onClick={() => act(webRestart)}>
                  Restart
                </button>
                <button className="ghost small-btn" onClick={() => webOpenLog()}>
                  Open log
                </button>
              </span>
            </div>
          )}
          {e.log && status.enabled && e.state === 'error' && <pre className="engine-log">{e.log}</pre>}

          <h4>Search engines</h4>
          <p className="dim small">
            Each search goes to all of these at once. Free engines sometimes refuse searches for a while when there are
            many in a short time; the others keep working.
          </p>
          <div className="web-engines">
            {status.engines.map((x) => {
              const refusedLast = x.refused && (!x.ok || x.refused > x.ok)
              return (
                <label key={x.name} className="check web-engine">
                  <input type="checkbox" checked={x.on} disabled={busy} onChange={(ev) => act(() => toggleEngine(x.name, ev.target.checked))} />
                  {x.label} <span className="dim">{x.kind === 'news' ? 'news' : ''}</span>
                  {x.on && refusedLast && <span className="small warn-text"> refused {ago(x.refused)}</span>}
                  {x.on && !refusedLast && x.ok && <span className="small ok-text"> answered {ago(x.ok)}</span>}
                </label>
              )
            })}
          </div>

          {status.enabled && (
            <>
              <h4>Try a search</h4>
              <div className="web-try">
                <input value={q} onChange={(ev) => setQ(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && tryIt()} placeholder="e.g. weather tomorrow" />
                <button className="ghost" disabled={test?.busy || !q.trim()} onClick={tryIt}>
                  Search
                </button>
              </div>
              {test?.busy && <p className="dim small">Searching…</p>}
              {test && !test.busy && !test.ok && <p className="small bad">{test.error}</p>}
              {test?.ok && (
                <div className="web-try-results small">
                  <div className="dim">
                    {test.results.length} results in {(test.ms / 1000).toFixed(1)} s{test.note ? ` · ${test.note}` : ''}
                  </div>
                  <ol>
                    {test.results.map((r) => (
                      <li key={r.url}>
                        <a href={r.url} target="_blank" rel="noreferrer">
                          {r.title || r.url}
                        </a>{' '}
                        <span className="dim">
                          {r.site}
                          {r.date ? ` · ${r.date}` : ''} · {r.engines.join(', ')}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}

          <div className="web-remove">
            {!confirmRemove ? (
              <button className="ghost small-btn" disabled={busy} onClick={() => setConfirmRemove(true)}>
                Remove the search engine…
              </button>
            ) : (
              <div className="confirm">
                <span>Remove the search engine ({mb(status.sizeBytes)})? Web search turns off. You can download it again later.</span>
                <span className="confirm-actions">
                  <button className="danger small-btn" disabled={busy} onClick={() => act(webRemove).then(() => setConfirmRemove(false))}>
                    Remove
                  </button>
                  <button className="ghost small-btn" onClick={() => setConfirmRemove(false)}>
                    Cancel
                  </button>
                </span>
              </div>
            )}
          </div>
        </>
      )}
      {msg && <p className="small bad">{msg}</p>}
    </section>
  )
}
