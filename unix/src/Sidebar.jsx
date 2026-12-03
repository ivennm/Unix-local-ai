import { useState } from 'react'
import { BrandMark } from './ThemeArt.jsx'
import { MobileModeSwitch } from './MobileMode.jsx'
import { isRemote } from './storage.js'
import { PlusIcon, SearchIcon, FolderIcon, GearIcon, SidebarIcon, ChevronIcon, TrashIcon, PencilIcon } from './Icons.jsx'

export default function Sidebar({
  collapsed,
  drawer, // phone width: 'open' | 'closed' (slides over the page); null on wider screens
  onToggle,
  chats,
  projects,
  view,
  onNav,
  onNewChat,
  onSearch,
  onRename,
  onDelete,
  mobileMode,
  onMobileMode,
  gif,
}) {
  const [recentsOpen, setRecentsOpen] = useState(true)
  const [editing, setEditing] = useState(null)
  const projectName = (id) => projects.find((p) => p.id === id)?.name

  if (collapsed) {
    return (
      <aside className="sidebar collapsed">
        <button className="icon-btn" title="Open sidebar" onClick={onToggle}>
          <SidebarIcon />
        </button>
        <button className="icon-btn" title="New chat" onClick={onNewChat}>
          <PlusIcon />
        </button>
        <button className="icon-btn" title="Search (Ctrl+K)" onClick={onSearch}>
          <SearchIcon />
        </button>
        <button className="icon-btn" title="Projects" onClick={() => onNav({ name: 'projects' })}>
          <FolderIcon />
        </button>
        <div className="spacer" />
        {!isRemote && <MobileModeSwitch variant="icon" tip="right" on={mobileMode} onChange={onMobileMode} />}
        <button className="icon-btn" title="Settings" onClick={() => onNav({ name: 'settings' })}>
          <GearIcon />
        </button>
      </aside>
    )
  }

  return (
    <aside className={`sidebar ${drawer ? `drawer ${drawer}` : ''}`} aria-hidden={drawer === 'closed' || undefined}>
      <div className="side-top">
        <button className="icon-btn" title="Close sidebar" onClick={onToggle}>
          <SidebarIcon />
        </button>
        <span className="brand">
          Unix
          <BrandMark />
        </span>
      </div>

      <nav className="side-nav">
        <button className={`nav-item ${view.name === 'home' && !mobileMode ? 'active' : ''}`} onClick={onNewChat}>
          <PlusIcon /> New chat
        </button>
        <button className="nav-item" onClick={onSearch}>
          <SearchIcon /> Search <kbd>Ctrl+K</kbd>
        </button>
        <button
          className={`nav-item ${view.name === 'projects' || view.name === 'project' ? 'active' : ''}`}
          onClick={() => onNav({ name: 'projects' })}
        >
          <FolderIcon /> Projects
        </button>
      </nav>

      <button className="section-head" onClick={() => setRecentsOpen((o) => !o)}>
        Recents <ChevronIcon width={14} height={14} className={recentsOpen ? '' : 'rot'} />
      </button>
      <div className="recents">
        {recentsOpen &&
          chats.map((c) => (
            <div
              key={c.id}
              className={`recent ${view.name === 'chat' && view.id === c.id ? 'active' : ''}`}
              onClick={() => editing !== c.id && onNav({ name: 'chat', id: c.id })}
              title={c.projectId ? `${c.title}\nProject: ${projectName(c.projectId)}` : c.title}
            >
              {editing === c.id ? (
                <input
                  autoFocus
                  defaultValue={c.title}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    onRename(c.id, e.target.value)
                    setEditing(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.target.blur()
                    if (e.key === 'Escape') setEditing(null)
                  }}
                />
              ) : (
                <span className="recent-title">{c.title}</span>
              )}
              {editing !== c.id && (
                <span className="recent-actions">
                  <button
                    className="mini"
                    title="Rename"
                    onClick={(e) => {
                      e.stopPropagation()
                      setEditing(c.id)
                    }}
                  >
                    <PencilIcon width={14} height={14} />
                  </button>
                  <button
                    className="mini"
                    title="Delete"
                    onClick={(e) => {
                      e.stopPropagation()
                      if (confirm(`Delete "${c.title}"? This removes the chat file.`)) onDelete(c.id)
                    }}
                  >
                    <TrashIcon width={14} height={14} />
                  </button>
                </span>
              )}
            </div>
          ))}
        {recentsOpen && chats.length === 0 && <div className="recent-empty">No chats yet</div>}
      </div>

      {gif}

      {!isRemote && <MobileModeSwitch className="nav-item" on={mobileMode} onChange={onMobileMode} />}

      <button
        className={`nav-item settings ${view.name === 'settings' ? 'active' : ''}`}
        onClick={() => onNav({ name: 'settings' })}
      >
        <GearIcon /> Settings
      </button>
    </aside>
  )
}
