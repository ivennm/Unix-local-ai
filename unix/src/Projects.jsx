import { useState } from 'react'
import { PlusIcon, FolderIcon, ChatIcon, BackIcon, TrashIcon } from './Icons.jsx'

const ago = (t) => {
  const s = (Date.now() - t) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(t).toLocaleDateString()
}

export function ProjectsPage({ projects, chats, onCreate, onOpen }) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [q, setQ] = useState('')

  const shown = projects
    .filter((p) => (p.name + ' ' + (p.description || '')).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt)

  return (
    <div className="page">
      <div className="page-head">
        <h1>Projects</h1>
        <button className="primary" onClick={() => setCreating(true)}>
          <PlusIcon width={16} height={16} /> New project
        </button>
      </div>

      {creating && (
        <form
          className="card form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            onCreate({ name: name.trim(), description: description.trim() })
            setCreating(false)
            setName('')
            setDescription('')
          }}
        >
          <label>
            Name
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Unix app" />
          </label>
          <label>
            Description <span className="dim">(optional)</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this project about?" />
          </label>
          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setCreating(false)}>
              Cancel
            </button>
            <button className="primary" disabled={!name.trim()}>
              Create project
            </button>
          </div>
        </form>
      )}

      <input className="page-search" placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} />

      <div className="project-grid">
        {shown.map((p) => {
          const n = chats.filter((c) => c.projectId === p.id).length
          return (
            <button key={p.id} className="card project-card" onClick={() => onOpen(p.id)}>
              <div className="project-name">
                <FolderIcon width={16} height={16} /> {p.name}
              </div>
              {p.description && <div className="project-desc">{p.description}</div>}
              <div className="dim small">
                {n} chat{n === 1 ? '' : 's'} · updated {ago(p.updatedAt)}
              </div>
            </button>
          )
        })}
      </div>
      {projects.length === 0 && !creating && (
        <p className="dim center">
          Projects group related chats and give them shared instructions. Create one to get started.
        </p>
      )}
    </div>
  )
}

export function ProjectPage({ project, chats, onBack, onUpdate, onDelete, onOpenChat, composer }) {
  const [instructions, setInstructions] = useState(project.instructions || '')
  const dirty = instructions !== (project.instructions || '')
  const list = chats.filter((c) => c.projectId === project.id)

  return (
    <div className="page project-page">
      <button className="link-back" onClick={onBack}>
        <BackIcon width={16} height={16} /> All projects
      </button>
      <div className="project-layout">
        <div className="project-main">
          <h1>{project.name}</h1>
          {project.description && <p className="dim">{project.description}</p>}
          {composer}
          <h3>Chats</h3>
          {list.length === 0 && <p className="dim">No chats in this project yet. Start one above.</p>}
          {list.map((c) => (
            <button key={c.id} className="project-chat" onClick={() => onOpenChat(c.id)}>
              <ChatIcon width={16} height={16} />
              <span>{c.title}</span>
              <span className="dim small">{ago(c.updatedAt)}</span>
            </button>
          ))}
        </div>
        <div className="project-side card">
          <h3>Instructions</h3>
          <p className="dim small">Added to the system prompt of every chat in this project.</p>
          <textarea
            rows={8}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="e.g. This is a React + Vite app. Prefer concise answers with code."
          />
          <button className="primary" disabled={!dirty} onClick={() => onUpdate({ instructions })}>
            Save instructions
          </button>
          <hr />
          <button
            className="danger"
            onClick={() => {
              if (confirm(`Delete project "${project.name}"? Its chats are kept and move to Recents.`)) onDelete()
            }}
          >
            <TrashIcon width={15} height={15} /> Delete project
          </button>
        </div>
      </div>
    </div>
  )
}
