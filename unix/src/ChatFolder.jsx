import { useEffect, useRef, useState } from 'react'
import { workspace } from './ollama.js'
import { isDesktop } from './storage.js'
import { FolderIcon, FolderPlusIcon } from './Icons.jsx'

// In the message box of a chat that isn't in a project: the folder the AI may work in for this chat (a project has
// its own, on the project page). Stored like a project's, under the chat's id (electron/workspace.cjs). Chosen on
// the PC only; a phone just sees which folder it is.
export default function ChatFolder({ id, title, busy, allowed = [], onAllowed, onError }) {
  const [dir, setDir] = useState(null)
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState('up')
  const ref = useRef(null)

  useEffect(() => {
    let alive = true
    setDir(null)
    workspace('get', id).then((r) => alive && setDir(r?.dir || null)).catch(() => {})
    return () => {
      alive = false
    }
  }, [id])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => !ref.current?.contains(e.target) && setOpen(false)
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const act = async (name) => {
    setOpen(false)
    try {
      const r = await workspace(name, id, title)
      if (name === 'open') return
      if (r?.ok) setDir(name === 'clear' ? null : r.dir)
      else if (r && !r.canceled) onError?.(r.error || 'That didn’t work.')
    } catch (e) {
      onError?.(String(e.message || e))
    }
  }

  const name = dir?.split(/[\\/]/).filter(Boolean).pop()
  if (!isDesktop) {
    return dir ? (
      <span className="chip" title={`The AI works in ${dir}`}>
        <FolderIcon width={15} height={15} /> <span className="chip-text">{name}</span>
      </span>
    ) : null
  }

  function toggle() {
    const r = ref.current?.getBoundingClientRect()
    if (r) setPlace(r.top >= window.innerHeight - r.bottom ? 'up' : 'down')
    setOpen((o) => !o)
  }

  return (
    <div className="chat-folder" ref={ref}>
      <button
        className={dir ? 'chip chat-folder-on' : 'attach'}
        aria-label={dir ? `Working folder: ${name}` : 'Add a folder for the AI to work in'}
        aria-haspopup="menu"
        aria-expanded={open}
        title={dir ? `The AI works in ${dir}` : 'Add a folder for the AI to work in'}
        onClick={toggle}
      >
        {dir ? (
          <>
            <FolderIcon width={15} height={15} /> <span className="chip-text">{name}</span>
          </>
        ) : (
          <FolderPlusIcon />
        )}
      </button>
      {open && (
        <div className={`chat-folder-pop ${place}`}>
          <div className="dim small chat-folder-note">
            {dir || 'The AI can read, create and change files in this folder. It asks before deleting or running anything, and file changes can be undone.'}
          </div>
          {dir && <button onClick={() => act('open')}>Open folder</button>}
          {!dir && (
            <button disabled={busy} onClick={() => act('create')}>
              Create a new folder
            </button>
          )}
          <button disabled={busy} onClick={() => act('choose')}>
            {dir ? 'Change folder…' : 'Choose a folder…'}
          </button>
          {dir && (
            <button disabled={busy} title="Nothing in the folder is deleted" onClick={() => act('clear')}>
              Stop using this folder
            </button>
          )}
          {allowed.length > 0 && (
            <button title={allowed.join('\n')} onClick={() => onAllowed?.([])}>
              Ask again before allowed commands ({allowed.length})
            </button>
          )}
        </div>
      )}
    </div>
  )
}
