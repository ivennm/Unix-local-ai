// Attachments in the interface (files-plan.md, step 1): adding files in the message box (paperclip, drag and
// drop, paste), their chips before and after sending, and what the AI read in them above its reply.
import { useCallback, useEffect, useRef, useState } from 'react'
import { saveFile, mediaUrl, openFile, showFile, canShowFile, downloadFile } from './ollama.js'
import { fileKind, unsupportedReason, MAX_FILES_PER_MESSAGE } from './attachments.js'
import { FileIcon, PaperclipIcon, DownloadIcon, FolderIcon } from './Icons.jsx'

const size = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
let tempIds = 0

/**
 * The files waiting in the message box. Each one is stored on the PC as soon as it's added, so sending is instant.
 * items: [{ key, name, size, kind, state: 'uploading'|'ready'|'error', error, file: { name, path, kind, size } }]
 */
export function usePendingFiles({ onError }) {
  const [items, setItems] = useState([])
  const itemsRef = useRef(items)
  itemsRef.current = items

  const add = useCallback(
    async (list) => {
      const incoming = [...(list || [])]
      if (!incoming.length) return
      const room = MAX_FILES_PER_MESSAGE - itemsRef.current.length
      if (room <= 0) return onError?.(`Up to ${MAX_FILES_PER_MESSAGE} files per message.`)
      const skipped = []
      const accepted = []
      for (const f of incoming.slice(0, room)) {
        const why = unsupportedReason(f.name)
        if (why) skipped.push(`${f.name}: ${why}`)
        else accepted.push(f)
      }
      if (incoming.length > room) skipped.push(`Only ${MAX_FILES_PER_MESSAGE} files per message.`)
      if (skipped.length) onError?.(skipped.join(' '))
      const fresh = accepted.map((f) => ({
        key: `f${++tempIds}`,
        blob: f,
        name: f.name || 'pasted image.png',
        size: f.size,
        kind: fileKind(f.name || 'pasted.png'),
        state: 'uploading',
      }))
      if (!fresh.length) return
      setItems((xs) => [...xs, ...fresh])
      for (const it of fresh) {
        let patch
        try {
          const r = await saveFile(it.name, new Uint8Array(await it.blob.arrayBuffer()))
          patch = r?.ok
            ? { state: 'ready', file: { name: r.file.name, path: r.file.path, size: r.file.size, kind: it.kind } }
            : { state: 'error', error: r?.error || 'Could not store the file.' }
        } catch (e) {
          patch = { state: 'error', error: String(e.message || e) }
        }
        setItems((xs) => xs.map((x) => (x.key === it.key ? { ...x, ...patch, blob: undefined } : x)))
      }
    },
    [onError]
  )
  const remove = (key) => setItems((xs) => xs.filter((x) => x.key !== key))
  const clear = () => setItems([])
  const ready = items.filter((x) => x.state === 'ready').map((x) => x.file)
  const uploading = items.some((x) => x.state === 'uploading')
  return { items, add, remove, clear, ready, uploading }
}

// Paperclip: opens the file picker (several files at once).
export function AttachButton({ onFiles, disabled }) {
  const input = useRef(null)
  return (
    <>
      <button className="attach" title="Add files or photos (or drag them here, or paste)" disabled={disabled} onClick={() => input.current?.click()}>
        <PaperclipIcon />
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </>
  )
}

// Dropping files anywhere on the window adds them (while this message box is on screen).
export function useFileDrop(onFiles, enabled) {
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!enabled) return undefined
    let depth = 0
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files')
    const enter = (e) => {
      if (!hasFiles(e)) return
      depth++
      setOver(true)
    }
    const leave = (e) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setOver(false)
    }
    const overFn = (e) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const drop = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      onFiles(e.dataTransfer.files)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', overFn)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', overFn)
      window.removeEventListener('drop', drop)
    }
  }, [onFiles, enabled])
  return over
}

function Thumb({ file }) {
  if (file.kind === 'image' && file.path) return <img className="file-thumb" src={mediaUrl(file.path)} alt="" />
  return (
    <span className="file-thumb icon">
      <FileIcon width={16} height={16} />
    </span>
  )
}

// Above the text box, before sending.
export function PendingFiles({ items, onRemove }) {
  if (!items.length) return null
  return (
    <div className="file-chips pending">
      {items.map((it) => (
        <span key={it.key} className={`file-chip ${it.state}`} title={it.error || it.name}>
          {it.state === 'uploading' ? <span className="spinner" /> : <Thumb file={it.file || { kind: it.kind }} />}
          <span className="file-chip-text">
            <span className="file-chip-name">{it.name}</span>
            <span className="file-chip-sub">{it.state === 'error' ? it.error : size(it.size)}</span>
          </span>
          <button className="file-chip-x" title="Remove" onClick={() => onRemove(it.key)}>
            ×
          </button>
        </span>
      ))}
    </div>
  )
}

// On a sent message, or the files a reply made (outputs). Click opens the preview panel (onOpen), or the file
// itself when there's no panel. Every chip can be downloaded; on the PC it can also be shown in its folder.
export function MessageFiles({ files, onOpen, outputs = false }) {
  if (!files?.length) return null
  return (
    <div className={`file-chips ${outputs ? 'outputs' : 'sent'}`}>
      {files.map((f) => (
        <span key={f.path} className="file-chip" title={f.name}>
          <button className="file-chip-open" onClick={() => (onOpen ? onOpen(f) : openFile(f.path))}>
            <Thumb file={f} />
            <span className="file-chip-text">
              <span className="file-chip-name">{f.name}</span>
              <span className="file-chip-sub">{outputs ? `${size(f.size || 0)} · click to preview` : size(f.size || 0)}</span>
            </span>
          </button>
          <button className="file-chip-x" title={canShowFile ? 'Save a copy…' : 'Download'} onClick={() => downloadFile(f.path, f.name)}>
            <DownloadIcon width={14} height={14} />
          </button>
          {canShowFile && (
            <button className="file-chip-x" title="Show in folder" onClick={() => showFile(f.path)}>
              <FolderIcon width={14} height={14} />
            </button>
          )}
        </span>
      ))}
    </div>
  )
}

const verb = {
  read: 'Read', view: 'Looked at', find: 'Searched for', make: 'Made', listen: 'Transcribed', list: 'Listed', open: 'Opened',
  write: 'Wrote', edit: 'Changed', mkdir: 'Made folder', delete: 'Deleted', run: 'Ran',
}
const ING = {
  read: 'Reading', view: 'Looking at', find: 'Searching for', make: 'Making', listen: 'Transcribing', list: 'Listing', open: 'Opening',
  write: 'Writing', edit: 'Changing', mkdir: 'Making folder', delete: 'Deleting', run: 'Running',
}
// A step that failed or was declined didn't happen: "Didn't delete x", not "Deleted x". (A command that ran and
// failed still ran.)
const NOT = { write: 'Didn’t write', edit: 'Didn’t change', mkdir: 'Didn’t make folder', delete: 'Didn’t delete', make: 'Couldn’t make', run: 'Didn’t run' }
const verbOf = (s) => (s.state === 'error' && (s.type !== 'run' || s.declined) && NOT[s.type]) || verb[s.type] || 'Read'
function summaryOf(steps) {
  const made = steps.filter((s) => s.type === 'make' && s.state === 'done').length
  const ws = steps.filter((s) => ['write', 'edit', 'mkdir', 'delete'].includes(s.type) && s.state === 'done').length
  const ran = steps.filter((s) => s.type === 'run' && s.state === 'done').length
  const parts = [
    made && `made ${made} file${made === 1 ? '' : 's'}`,
    ws && `changed ${ws} file${ws === 1 ? '' : 's'} in the folder`,
    ran && `ran ${ran} command${ran === 1 ? '' : 's'}`,
  ].filter(Boolean)
  const text = parts.length ? parts.join(', ') : `worked with the files`
  return `${text[0].toUpperCase()}${text.slice(1)} · ${steps.length} step${steps.length === 1 ? '' : 's'}`
}

// Above a reply: "Read worksheet.pdf, pages 5–8" while it works, then a summary (click for the steps).
export function FileSteps({ steps, busy }) {
  const [open, setOpen] = useState(false)
  if (!steps?.length) return null
  const running = busy && steps.find((s) => s.state === 'running')
  const summary = running
    ? `${ING[running.type] || 'Reading'} ${running.label}…`
    : steps.length === 1
      ? `${verbOf(steps[0])} ${steps[0].label}`
      : summaryOf(steps)
  return (
    <div className="web-activity">
      <button className="web-summary" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {running ? <span className="spinner" /> : <FileIcon width={14} height={14} />}
        <span>{summary}</span>
        <span className="dim">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ol className="web-steps">
          {steps.map((s, i) => (
            <li key={i} className={s.state}>
              {verbOf(s)} <strong>{s.label}</strong>
              {s.state === 'error' && <span className="bad"> · {s.detail}</span>}
              {s.state === 'done' && s.detail && <span className="dim"> · {s.detail}</span>}
              {s.output && <pre className="step-output">{s.output}</pre>}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
