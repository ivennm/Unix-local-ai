import { useMemo, useState } from 'react'
import { SearchIcon, ChatIcon } from './Icons.jsx'

// Ctrl+K: search chat titles and message text across every saved chat.
export default function SearchModal({ chats, projects, onOpen, onClose }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return chats.slice(0, 20).map((c) => ({ chat: c, snippet: '' }))
    const out = []
    for (const c of chats) {
      const inTitle = c.title.toLowerCase().includes(needle)
      let snippet = ''
      for (const m of c.messages) {
        const idx = m.content.toLowerCase().indexOf(needle)
        if (idx >= 0) {
          const start = Math.max(0, idx - 40)
          snippet = (start ? '…' : '') + m.content.slice(start, idx + needle.length + 60).replace(/\s+/g, ' ')
          break
        }
      }
      if (inTitle || snippet) out.push({ chat: c, snippet })
    }
    return out.slice(0, 50)
  }, [q, chats])

  const projectName = (id) => projects.find((p) => p.id === id)?.name

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="search-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="search-input">
          <SearchIcon />
          <input
            autoFocus
            placeholder="Search chats…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setSel(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, results.length - 1))
              if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0))
              if (e.key === 'Enter' && results[sel]) onOpen(results[sel].chat.id)
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="search-results">
          {!q.trim() && results.length > 0 && <div className="search-label">Recent chats</div>}
          {results.map((r, i) => (
            <button
              key={r.chat.id}
              className={`search-item ${i === sel ? 'sel' : ''}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => onOpen(r.chat.id)}
            >
              <ChatIcon width={16} height={16} />
              <div>
                <div className="search-title">
                  {r.chat.title}
                  {r.chat.projectId && <span className="search-proj">{projectName(r.chat.projectId)}</span>}
                </div>
                {r.snippet && <div className="search-snippet">{r.snippet}</div>}
              </div>
            </button>
          ))}
          {results.length === 0 && <div className="search-empty">No chats match “{q}”.</div>}
        </div>
      </div>
    </div>
  )
}
