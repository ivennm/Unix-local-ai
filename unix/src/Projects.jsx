import { useEffect, useState } from 'react'
import { PlusIcon, FolderIcon, ChatIcon, BackIcon, TrashIcon } from './Icons.jsx'
import { workspace } from './ollama.js'
import { isDesktop } from './storage.js'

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

// A folder on the PC the AI can create and change files in for this project (files-plan.md, step 4). Chosen on the
// PC only; a phone sees which folder it is.
function WorkingFolder({ project, onUpdate }) {
  const [dir, setDir] = useState(undefined)
  const [error, setError] = useState('')
  useEffect(() => {
    workspace('get', project.id).then((r) => setDir(r?.dir || null)).catch(() => setDir(null))
  }, [project.id])
  const act = async (name) => {
    setError('')
    const r = await workspace(name, project.id, project.name)
    if (r?.ok) setDir(name === 'clear' ? null : r.dir)
    else if (r && !r.canceled) setError(r.error || 'That didn’t work.')
  }
  const allowed = project.allowedCommands || []
  return (
    <div className="working-folder">
      <h3>Working folder</h3>
      <p className="dim small">
        A folder on this PC where the AI can create and change files for this project. In Coding it can also build and run
        apps there (it asks before running anything). Every change can be undone.
      </p>
      {dir === undefined ? null : dir ? (
        <>
          <div className="ws-path" title={dir}>
            <FolderIcon width={15} height={15} /> <span>{dir}</span>
          </div>
          {isDesktop && (
            <div className="row-btns">
              <button className="ghost small-btn" onClick={() => act('open')}>
                Open
              </button>
              <button className="ghost small-btn" onClick={() => act('choose')}>
                Change…
              </button>
              <button
                className="ghost small-btn"
                onClick={() => confirm('Stop using this folder? Nothing in it is deleted.') && act('clear')}
              >
                Remove
              </button>
            </div>
          )}
        </>
      ) : isDesktop ? (
        <div className="row-btns">
          <button className="primary small-btn" onClick={() => act('create')}>
            Create a new folder
          </button>
          <button className="ghost small-btn" onClick={() => act('choose')}>
            Choose a folder…
          </button>
        </div>
      ) : (
        <p className="dim small">No folder yet. Choose one on the PC, on this project’s page.</p>
      )}
      {error && <p className="bad small">{error}</p>}
      {allowed.length > 0 && (
        <details className="allowed-cmds">
          <summary className="small">Commands allowed without asking ({allowed.length})</summary>
          {allowed.map((c) => (
            <div key={c} className="allowed-cmd">
              <code>{c}</code>
              <button className="ghost small-btn" onClick={() => onUpdate({ allowedCommands: allowed.filter((x) => x !== c) })}>
                Remove
              </button>
            </div>
          ))}
        </details>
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
          <WorkingFolder project={project} onUpdate={onUpdate} />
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
