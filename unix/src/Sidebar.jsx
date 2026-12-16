import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BrandMark, SideArt } from './ThemeArt.jsx'
import { MobileModeButton } from './MobileMode.jsx'
import { isRemote } from './storage.js'
import {
  PlusIcon, SearchIcon, FolderIcon, GearIcon, SidebarIcon, ChevronIcon, TrashIcon, PencilIcon, LockIcon, UnlockIcon,
  DotsIcon, FolderPlusIcon,
} from './Icons.jsx'

// Folders: sections above Recents that chats can be moved into (right-click, the "⋯" button, or drag a chat onto
// a folder). A folder with a password shows only its name until it's unlocked; App.jsx keeps which are unlocked.
// onFolder(action, …): 'create' → new id · 'rename' id name · 'delete' id · 'move' chatId folderId|null ·
// 'unlock' id · 'lock' id · 'password' id (set or change) · 'removePassword' id
export default function Sidebar({
  collapsed,
  drawer, // phone width: 'open' | 'closed' (slides over the page); null on wider screens
  onToggle,
  chats,
  projects,
  folders = [],
  unlocked, // Set of folder ids unlocked in this session
  view,
  onNav,
  onNewChat,
  onSearch,
  onRename,
  onDelete,
  onFolder,
  marks = {}, // chats to highlight: id → 'done' | 'ask'
  tickets = [], // the line for the graphics card (src/gpuQueue.js)
  gif,
}) {
  const [recentsOpen, setRecentsOpen] = useState(true)
  const [closedFolders, setClosedFolders] = useState(() => new Set())
  const [editing, setEditing] = useState(null) // chat id being renamed
  const [editingFolder, setEditingFolder] = useState(null)
  const [menu, setMenu] = useState(null) // { x, y, items }
  const [dropTarget, setDropTarget] = useState(null) // folder id, or 'recents'
  const projectName = (id) => projects.find((p) => p.id === id)?.name

  if (collapsed) {
    return (
      <aside className="sidebar collapsed">
        <button className={`icon-btn ${Object.keys(marks).length ? 'has-mark' : ''}`} title="Open sidebar" onClick={onToggle}>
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
        {!isRemote && <MobileModeButton variant="icon" active={view.name === 'mobile'} onOpen={() => onNav({ name: 'mobile' })} />}
        <button className="icon-btn" title="Settings" onClick={() => onNav({ name: 'settings' })}>
          <GearIcon />
        </button>
      </aside>
    )
  }

  const folderIds = new Set(folders.map((f) => f.id))
  const locked = (f) => !!f.password && !unlocked?.has(f.id)
  const inFolder = (id) => chats.filter((c) => c.folderId === id)
  const recents = chats.filter((c) => !c.folderId || !folderIds.has(c.folderId))

  const openMenu = (e, items) => {
    e.preventDefault()
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect?.()
    // From a right-click: at the pointer. From the "⋯" button: under it.
    const x = e.type === 'contextmenu' ? e.clientX : r.left
    const y = e.type === 'contextmenu' ? e.clientY : r.bottom + 4
    setMenu({ x, y, items })
  }

  // Long press (touch and pen) opens the same menu as a right-click. Android also sends its own contextmenu
  // on a long press, which just opens the same menu again; iPhones don't, so this is what works there.
  // items is a function so the menu is built when it opens. The click that ends the press is swallowed.
  const press = useRef(null)
  const longPress = (items) => ({
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' || e.button > 0) return
      e.stopPropagation() // the innermost row wins over the list around it
      clearTimeout(press.current?.timer)
      const p = { x: e.clientX, y: e.clientY, fired: false }
      p.timer = setTimeout(() => {
        p.fired = true
        navigator.vibrate?.(12)
        setMenu({ x: p.x, y: p.y, items: items() })
      }, 500)
      press.current = p
    },
    onPointerMove: (e) => {
      const p = press.current
      if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) clearTimeout(p.timer)
    },
    onPointerUp: () => clearTimeout(press.current?.timer),
    onPointerCancel: () => clearTimeout(press.current?.timer), // scrolling
    onClickCapture: (e) => {
      if (!press.current?.fired) return
      press.current = null
      e.stopPropagation()
      e.preventDefault()
    },
  })
  // Phones and tablets drag chats with Move to instead: a held finger is the long press, not a drag.
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  const newFolder = () => {
    const id = onFolder('create')
    if (id) setEditingFolder(id)
  }

  const areaMenu = [{ label: 'New folder', icon: <FolderPlusIcon width={15} height={15} />, run: newFolder }]

  const folderMenu = (f) => {
    if (locked(f)) {
      return [
        { label: 'Unlock…', icon: <UnlockIcon width={15} height={15} />, run: () => onFolder('unlock', f.id) },
        { label: 'New folder', icon: <FolderPlusIcon width={15} height={15} />, run: newFolder },
      ]
    }
    return [
      { label: 'Rename', icon: <PencilIcon width={15} height={15} />, run: () => setEditingFolder(f.id) },
      f.password
        ? { label: 'Change password…', icon: <LockIcon width={15} height={15} />, run: () => onFolder('password', f.id) }
        : { label: 'Add password…', icon: <LockIcon width={15} height={15} />, run: () => onFolder('password', f.id) },
      ...(f.password
        ? [
            { label: 'Lock now', icon: <LockIcon width={15} height={15} />, run: () => onFolder('lock', f.id) },
            { label: 'Remove password…', icon: <UnlockIcon width={15} height={15} />, run: () => onFolder('removePassword', f.id) },
          ]
        : []),
      { sep: true },
      { label: 'New folder', icon: <FolderPlusIcon width={15} height={15} />, run: newFolder },
      { label: 'Delete folder', icon: <TrashIcon width={15} height={15} />, danger: true, run: () => onFolder('delete', f.id) },
    ]
  }

  const chatMenu = (c) => {
    const here = c.folderId && folderIds.has(c.folderId) ? c.folderId : null
    const targets = folders.filter((f) => f.id !== here)
    return [
      { label: 'Rename', icon: <PencilIcon width={15} height={15} />, run: () => setEditing(c.id) },
      ...(targets.length || here ? [{ sep: true }, { head: 'Move to' }] : []),
      ...targets.map((f) => ({
        label: f.name,
        icon: locked(f) ? <LockIcon width={15} height={15} /> : <FolderIcon width={15} height={15} />,
        run: () => (locked(f) ? onFolder('unlock', f.id, () => onFolder('move', c.id, f.id)) : onFolder('move', c.id, f.id)),
      })),
      ...(here ? [{ label: 'Recents (out of the folder)', icon: <ChevronIcon width={15} height={15} />, run: () => onFolder('move', c.id, null) }] : []),
      { sep: true },
      { label: 'New folder', icon: <FolderPlusIcon width={15} height={15} />, run: newFolder },
      {
        label: 'Delete chat',
        icon: <TrashIcon width={15} height={15} />,
        danger: true,
        run: () => confirm(`Delete "${c.title}"? A copy is kept in Backup chats; you can bring it back from Settings.`) && onDelete(c.id),
      },
    ]
  }

  // Dragging a chat onto a folder (or Recents) moves it there.
  const dropProps = (target) => ({
    onDragOver: (e) => {
      if (!e.dataTransfer.types.includes('application/x-unix-chat')) return
      e.preventDefault()
      setDropTarget(target)
    },
    onDragLeave: () => setDropTarget((t) => (t === target ? null : t)),
    onDrop: (e) => {
      const id = e.dataTransfer.getData('application/x-unix-chat')
      setDropTarget(null)
      if (!id) return
      e.preventDefault()
      const f = folders.find((x) => x.id === target)
      if (f && locked(f)) onFolder('unlock', f.id, () => onFolder('move', id, f.id))
      else onFolder('move', id, target === 'recents' ? null : target)
    },
  })

  const chatRow = (c) => (
    <div
      key={c.id}
      className={`recent ${view.name === 'chat' && view.id === c.id ? 'active' : ''} ${marks[c.id] ? `marked ${marks[c.id]}` : ''}`}
      onClick={() => editing !== c.id && onNav({ name: 'chat', id: c.id })}
      onContextMenu={(e) => openMenu(e, chatMenu(c))}
      {...(editing !== c.id ? longPress(() => chatMenu(c)) : {})}
      draggable={editing !== c.id && !touch}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-unix-chat', c.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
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
      {editing !== c.id && <ChatMark mark={marks[c.id]} ticket={tickets.find((t) => t.chatId === c.id)} />}
      {editing !== c.id && (
        <span className="recent-actions">
          <button className="mini" title="More: rename, move to a folder, delete" onClick={(e) => openMenu(e, chatMenu(c))}>
            <DotsIcon width={18} height={18} />
          </button>
        </span>
      )}
    </div>
  )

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
        <button className={`nav-item ${view.name === 'home' ? 'active' : ''}`} onClick={onNewChat}>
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

      {/* Right-click anywhere in the lists for "New folder". */}
      <div className="side-lists" onContextMenu={(e) => openMenu(e, areaMenu)} {...longPress(() => areaMenu)}>
        {folders.map((f) => {
          const isLocked = locked(f)
          const open = !isLocked && !closedFolders.has(f.id)
          const list = isLocked ? [] : inFolder(f.id)
          return (
            <div key={f.id} className={`side-folder ${dropTarget === f.id ? 'drop' : ''}`} {...dropProps(f.id)}>
              <div
                className="section-row"
                onContextMenu={(e) => openMenu(e, folderMenu(f))}
                {...(editingFolder !== f.id ? longPress(() => folderMenu(f)) : {})}
              >
                {editingFolder === f.id ? (
                  <input
                    className="folder-name-input"
                    autoFocus
                    defaultValue={f.name}
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => {
                      onFolder('rename', f.id, e.target.value)
                      setEditingFolder(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        onFolder('rename', f.id, e.target.value)
                        setEditingFolder(null)
                      }
                      if (e.key === 'Escape') setEditingFolder(null)
                    }}
                  />
                ) : (
                  <button
                    className="section-head folder-head"
                    title={isLocked ? `${f.name} is locked. Click to unlock.` : f.name}
                    onClick={() =>
                      isLocked
                        ? onFolder('unlock', f.id)
                        : setClosedFolders((s) => {
                            const n = new Set(s)
                            n.has(f.id) ? n.delete(f.id) : n.add(f.id)
                            return n
                          })
                    }
                  >
                    {isLocked ? <LockIcon width={13} height={13} /> : f.password ? <UnlockIcon width={13} height={13} /> : <FolderIcon width={13} height={13} />}
                    <span className="folder-label">{f.name}</span>
                    {!isLocked && <ChevronIcon width={14} height={14} className={open ? '' : 'rot'} />}
                  </button>
                )}
                {editingFolder !== f.id && (
                  <button className="mini section-more" title="Folder options" onClick={(e) => openMenu(e, folderMenu(f))}>
                    <DotsIcon width={18} height={18} />
                  </button>
                )}
              </div>
              {open && (
                <div className="recents">
                  {list.map(chatRow)}
                  {list.length === 0 && <div className="recent-empty">{touch ? 'Empty. Hold a chat, then Move to.' : 'Empty. Drag a chat here, or use ⋯ on a chat.'}</div>}
                </div>
              )}
            </div>
          )
        })}

        <div className={`side-folder ${dropTarget === 'recents' ? 'drop' : ''}`} {...dropProps('recents')}>
          <div className="section-row">
            <button className="section-head" onClick={() => setRecentsOpen((o) => !o)}>
              Recents <ChevronIcon width={14} height={14} className={recentsOpen ? '' : 'rot'} />
            </button>
            <button className="mini section-more" title="New folder" onClick={newFolder}>
              <FolderPlusIcon width={18} height={18} />
            </button>
          </div>
          <div className="recents">
            {recentsOpen && recents.map(chatRow)}
            {recentsOpen && recents.length === 0 && <div className="recent-empty">No chats yet</div>}
          </div>
        </div>
      </div>

      <SideArt />
      {gif}

      {!isRemote && <MobileModeButton className="nav-item" active={view.name === 'mobile'} onOpen={() => onNav({ name: 'mobile' })} />}

      <button
        className={`nav-item settings ${view.name === 'settings' ? 'active' : ''}`}
        onClick={() => onNav({ name: 'settings' })}
      >
        <GearIcon /> Settings
      </button>

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </aside>
  )
}

// Right of a chat's title: its number in the queue, that it's being answered, or that it's done.
function ChatMark({ mark, ticket }) {
  if (mark === 'ask') return <span className="chat-mark ask" title="It needs your answer to go on">?</span>
  if (ticket && ticket.place === 0) return <span className="spinner chat-busy" title={`Being answered (${ticket.device})`} />
  if (ticket) return <span className="chat-mark" title={`In the queue (${ticket.device})`}>{ticket.place ?? '…'}</span>
  if (mark === 'done') return <span className="chat-dot" role="img" aria-label="New reply" title="New reply" />
  return null
}

// A small menu at the pointer; closes on a click elsewhere, Escape, scrolling or resizing.
function ContextMenu({ x, y, items, onClose }) {
  const ref = useRef(null)
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect()
    setPos({ left: Math.max(6, Math.min(x, innerWidth - r.width - 6)), top: Math.max(6, Math.min(y, innerHeight - r.height - 6)) })
  }, [x, y])
  useEffect(() => {
    const close = (e) => !ref.current?.contains(e.target) && onClose()
    const key = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', key)
    window.addEventListener('resize', onClose)
    window.addEventListener('wheel', onClose, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', key)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('wheel', onClose)
    }
  }, [onClose])
  return (
    <div className="ctx-menu" ref={ref} style={pos} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="ctx-sep" />
        ) : it.head ? (
          <div key={i} className="ctx-head">{it.head}</div>
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`ctx-item ${it.danger ? 'danger-text' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              onClose()
              it.run()
            }}
          >
            {it.icon}
            <span>{it.label}</span>
          </button>
        )
      )}
    </div>
  )
}
