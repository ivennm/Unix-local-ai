import { useEffect, useMemo, useState } from 'react'
import { listBackups, deleteBackups, restoreBackup, openFolder } from './storage.js'
import { FolderIcon } from './Icons.jsx'

// Settings → Backup chats (electron/backups.cjs). Every deleted chat is copied here first, with its attached
// files. Unix never deletes them on its own: only from here, by hand, one at a time or by when they were deleted.

const DAY = 24 * 60 * 60 * 1000
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
// First day of the week where the user is (Monday in most places, Sunday in the US); 1 = Monday … 7 = Sunday.
function firstWeekday() {
  try {
    const loc = new Intl.Locale(navigator.language)
    return (loc.getWeekInfo?.() || loc.weekInfo)?.firstDay || 1
  } catch {
    return 1
  }
}
function startOfWeek(d) {
  const day = d.getDay() || 7 // 1 = Monday … 7 = Sunday
  const back = (day - firstWeekday() + 7) % 7
  return new Date(startOfDay(d).getTime() - back * DAY)
}

// Each choice → [from, to) in ms, from the time it's asked.
const RANGES = [
  { id: 'all', label: 'All backups', range: () => [0, Infinity] },
  { id: 'hour', label: 'Recent (the last hour)', range: (now) => [now - 60 * 60 * 1000, Infinity] },
  { id: 'today', label: 'From today', range: (now) => [startOfDay(new Date(now)).getTime(), Infinity] },
  {
    id: 'yesterday',
    label: 'From yesterday',
    range: (now) => {
      const today = startOfDay(new Date(now)).getTime()
      return [startOfDay(new Date(today - DAY / 2)).getTime(), today]
    },
  },
  { id: 'week', label: 'From this week', range: (now) => [startOfWeek(new Date(now)).getTime(), Infinity] },
  {
    id: 'lastweek',
    label: 'From last week',
    range: (now) => {
      const thisWeek = startOfWeek(new Date(now)).getTime()
      return [startOfWeek(new Date(thisWeek - DAY / 2)).getTime(), thisWeek]
    },
  },
  { id: '7d', label: 'The last 7 days', range: (now) => [now - 7 * DAY, Infinity] },
  {
    id: 'month',
    label: 'From this month',
    range: (now) => {
      const d = new Date(now)
      return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), Infinity]
    },
  },
  {
    id: 'lastmonth',
    label: 'From last month',
    range: (now) => {
      const d = new Date(now)
      return [new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), new Date(d.getFullYear(), d.getMonth(), 1).getTime()]
    },
  },
  { id: '30d', label: 'The last 30 days', range: (now) => [now - 30 * DAY, Infinity] },
  { id: 'older', label: 'Older than 30 days', range: (now) => [0, now - 30 * DAY] },
  { id: 'dates', label: 'From one date to another…' },
]

// "2026-12-08" (a date input) → local midnight.
const dayOf = (s) => {
  const [y, m, d] = String(s).split('-').map(Number)
  return y ? new Date(y, m - 1, d).getTime() : NaN
}
const iso = (t) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const sizeText = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)
const whenText = (t) => {
  const d = new Date(t)
  const today = startOfDay(new Date()).getTime()
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (t >= today) return `Today, ${time}`
  if (t >= today - DAY) return `Yesterday, ${time}`
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}, ${time}`
}

export default function BackupSettings({ onRestored }) {
  const [data, setData] = useState(null) // { dir, backups }
  const [choice, setChoice] = useState('all')
  const [from, setFrom] = useState(() => iso(Date.now() - 7 * DAY))
  const [to, setTo] = useState(() => iso(Date.now()))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [showAll, setShowAll] = useState(false)

  const load = () =>
    listBackups()
      .then(setData)
      .catch((e) => setMsg(`Couldn't read the backups: ${e.message}`))
  useEffect(() => {
    load()
  }, [])

  const backups = data?.backups || []
  const matching = useMemo(() => {
    let a, b
    if (choice === 'dates') {
      a = dayOf(from)
      b = dayOf(to) + DAY // the whole "to" day
      if (!(a < b)) return []
    } else {
      ;[a, b] = RANGES.find((r) => r.id === choice).range(Date.now())
    }
    return backups.filter((x) => x.deletedAt >= a && x.deletedAt < b)
  }, [backups, choice, from, to])

  if (!data) return null
  const total = backups.reduce((n, b) => n + b.bytes, 0)
  const shown = showAll ? backups : backups.slice(0, 6)
  const label = RANGES.find((r) => r.id === choice).label

  async function remove(list, what) {
    if (!list.length) return
    const n = list.length
    if (!confirm(`Delete ${what}? ${n === 1 ? 'This backup is' : `These ${n} backups are`} gone for good after this; ${n === 1 ? 'it' : 'they'} can't be brought back.`)) return
    setBusy(true)
    try {
      const done = await deleteBackups(list.map((b) => b.id))
      setMsg(`Deleted ${done} backup${done === 1 ? '' : 's'}.`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function restore(b) {
    setBusy(true)
    try {
      await restoreBackup(b.id)
      setMsg(`“${b.title}” is back in your chats.`)
      await Promise.all([load(), onRestored?.()])
    } catch (e) {
      setMsg(`Couldn't bring it back: ${e.message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card settings-section backups">
      <h3>Backup chats</h3>
      <p className="dim small">
        When you delete a chat, a copy of it and the files added to it goes here first. Unix never deletes these by
        itself; only you can, here.
      </p>
      <div className="folder-row">
        <div>
          <div className="folder-label">
            {backups.length === 0 ? 'No backups yet' : `${backups.length} backup${backups.length === 1 ? '' : 's'} · ${sizeText(total)}`}
          </div>
          <code className="folder-path">{data.dir}</code>
        </div>
        <div className="folder-actions">
          <button className="ghost" onClick={() => openFolder(data.dir)} disabled={backups.length === 0}>
            <FolderIcon width={15} height={15} /> Open
          </button>
        </div>
      </div>

      {backups.length > 0 && (
        <>
          <ul className="backup-list">
            {shown.map((b) => (
              <li key={b.id}>
                <div className="backup-info">
                  <span className="backup-title">{b.title}</span>
                  <span className="dim small">
                    Deleted {whenText(b.deletedAt)} · {b.messages} message{b.messages === 1 ? '' : 's'}
                    {b.files ? ` · ${b.files} file${b.files === 1 ? '' : 's'}` : ''} · {sizeText(b.bytes)}
                  </span>
                </div>
                <button className="ghost" disabled={busy} onClick={() => restore(b)} title="Put the chat back in Recents">
                  Restore
                </button>
                <button className="ghost danger-text" disabled={busy} onClick={() => remove([b], `the backup of “${b.title}”`)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
          {backups.length > 6 && (
            <button className="link-btn small" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all ${backups.length}`}
            </button>
          )}

          <div className="backup-delete">
            <div className="folder-label">Delete backups</div>
            <div className="backup-delete-row">
              <select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label="Which backups to delete">
                {RANGES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
              {choice === 'dates' && (
                <span className="backup-dates">
                  <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
                  <span className="dim">to</span>
                  <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To" />
                </span>
              )}
              <button
                className="danger"
                disabled={busy || matching.length === 0}
                onClick={() =>
                  remove(
                    matching,
                    choice === 'all'
                      ? `all ${matching.length} backups`
                      : `${matching.length} backup${matching.length === 1 ? '' : 's'} (${choice === 'dates' ? `${from} to ${to}` : label.toLowerCase()})`
                  )
                }
              >
                {matching.length === 0 ? 'None match' : `Delete ${matching.length} backup${matching.length === 1 ? '' : 's'}`}
              </button>
            </div>
            <p className="dim small">Goes by when the chat was deleted.</p>
          </div>
        </>
      )}
      {msg && <p className="dim small">{msg}</p>}
    </section>
  )
}
