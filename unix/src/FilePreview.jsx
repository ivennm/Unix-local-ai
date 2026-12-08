// The preview panel (files-plan.md): click a file in a chat (an attachment or a file the AI made) and it opens
// here, beside the chat on the PC and full screen on a phone. PDFs, pictures, Word, Excel, PowerPoint, text, code,
// Markdown, CSV, HTML and audio. Download works everywhere; Open and Show in folder on the PC.
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { mediaUrl, downloadFile, openFile, showFile, canShowFile } from './ollama.js'
import { readFile, pdfDoc, extOf, kindLabel } from './attachments.js'
import { csvHtml } from './readOffice.js'
import { mathDollars } from './mathText.js'
import { MD_PLUGINS } from './ChatView.jsx'
import { DownloadIcon, ExternalIcon, FolderIcon, CloseIcon, FileIcon } from './Icons.jsx'

const size = (n) => (!n ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const WIDTH_KEY = 'unix.previewWidth'

export default function FilePreview({ file, onClose, narrow }) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 520)
  const [note, setNote] = useState('')
  useEffect(() => setNote(''), [file?.path])
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Drag the left edge to resize (PC).
  const startDrag = (e) => {
    e.preventDefault()
    const x0 = e.clientX
    const w0 = width
    const move = (ev) => setWidth(Math.min(Math.max(320, w0 + (x0 - ev.clientX)), Math.round(window.innerWidth * 0.7)))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setWidth((w) => {
        localStorage.setItem(WIDTH_KEY, String(w))
        return w
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  async function download() {
    const r = await downloadFile(file.path, file.name)
    if (r?.ok && r.path) setNote(`Saved to ${r.path}`)
    else if (r && r.ok === false && !r.canceled) setNote(r.error || 'Could not save it.')
  }

  return (
    <aside className={`preview-panel ${narrow ? 'full' : ''}`} style={narrow ? undefined : { width }} aria-label={`Preview of ${file.name}`}>
      {!narrow && <div className="preview-resize" onPointerDown={startDrag} title="Drag to resize" />}
      <div className="preview-head">
        <FileIcon width={16} height={16} />
        <div className="preview-title">
          <div className="preview-name" title={file.name}>
            {file.name}
          </div>
          <div className="dim small">
            {[file.output ? 'Made by the AI' : kindLabel[file.kind] || extOf(file.name).toUpperCase(), size(file.size)].filter(Boolean).join(' · ')}
          </div>
        </div>
        <button className="icon-btn" title={canShowFile ? 'Save a copy…' : 'Download'} onClick={download}>
          <DownloadIcon />
        </button>
        <button className="icon-btn" title={canShowFile ? 'Open in its app' : 'Open in a new tab'} onClick={() => openFile(file.path)}>
          <ExternalIcon />
        </button>
        {canShowFile && (
          <button className="icon-btn" title="Show in folder" onClick={() => showFile(file.path)}>
            <FolderIcon />
          </button>
        )}
        <button className="icon-btn" title="Close preview (Esc)" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {note && (
        <div className="preview-note small" onClick={() => setNote('')}>
          {note}
        </div>
      )}
      <div className="preview-body">
        <PreviewBody key={file.path} file={file} onDownload={download} />
      </div>
    </aside>
  )
}

function PreviewBody({ file, onDownload }) {
  const kind = file.kind
  const url = mediaUrl(file.path)
  if (kind === 'image') return <img className="preview-image" src={url} alt={file.name} />
  if (kind === 'pdf') return <PdfPages path={file.path} />
  if (kind === 'audio') return <audio className="preview-audio" src={url} controls />
  if (['docx', 'xlsx', 'pptx'].includes(kind)) return <OfficeView file={file} />
  if (kind === 'text') return <TextView file={file} />
  if (/^(mp4|webm|mov)$/.test(extOf(file.name))) return <video className="preview-image" src={url} controls />
  return (
    <div className="preview-empty">
      <p>There’s no preview for this kind of file.</p>
      <button className="primary" onClick={onDownload}>
        Download
      </button>
    </div>
  )
}

function useLoad(fn, deps) {
  const [state, setState] = useState({ loading: true })
  useEffect(() => {
    let alive = true
    setState({ loading: true })
    fn()
      .then((v) => alive && setState({ value: v }))
      .catch((e) => alive && setState({ error: String(e.message || e) }))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}

const Loading = () => (
  <div className="preview-empty">
    <span className="spinner" /> Loading…
  </div>
)
const Failed = ({ error }) => <div className="preview-empty bad">Couldn’t show this file: {error}</div>

function OfficeView({ file }) {
  const s = useLoad(() => readFile(file), [file.path])
  if (s.loading) return <Loading />
  if (s.error) return <Failed error={s.error} />
  // readOffice.js builds this HTML: Word through a strict sanitiser, Excel and PowerPoint from escaped text.
  return <div className={`preview-doc ${file.kind}`} dangerouslySetInnerHTML={{ __html: s.value.html || '' }} />
}

const MAX_TEXT = 400000
function TextView({ file }) {
  const [mode, setMode] = useState('view')
  const s = useLoad(async () => {
    const r = await fetch(mediaUrl(file.path))
    if (!r.ok) throw new Error(`missing (${r.status})`)
    return (await r.text()).slice(0, MAX_TEXT)
  }, [file.path])
  if (s.loading) return <Loading />
  if (s.error) return <Failed error={s.error} />
  const ext = extOf(file.name)
  const text = s.value
  const viewable = ['md', 'markdown', 'csv', 'tsv', 'html', 'htm'].includes(ext)
  const toggle = viewable && (
    <div className="preview-toggle">
      <button className={mode === 'view' ? 'on' : ''} onClick={() => setMode('view')}>
        {ext.startsWith('htm') ? 'Page' : 'Formatted'}
      </button>
      <button className={mode === 'code' ? 'on' : ''} onClick={() => setMode('code')}>
        Text
      </button>
    </div>
  )
  let body
  if (viewable && mode === 'view') {
    if (ext === 'md' || ext === 'markdown')
      body = (
        <div className="md preview-md">
          <ReactMarkdown remarkPlugins={MD_PLUGINS.remark} rehypePlugins={MD_PLUGINS.rehype}>
            {mathDollars(text)}
          </ReactMarkdown>
        </div>
      )
    else if (ext === 'csv' || ext === 'tsv') body = <div className="preview-doc" dangerouslySetInnerHTML={{ __html: csvHtml(text) }} />
    // HTML: shown in a frame that can't run scripts or reach the app.
    else body = <iframe className="preview-frame" sandbox="" srcDoc={text} title={file.name} />
  } else body = <pre className="preview-code">{text}</pre>
  return (
    <>
      {toggle}
      {body}
    </>
  )
}

// PDF pages drawn with pdf.js as they scroll into view (sharp on high-DPI screens).
function PdfPages({ path }) {
  const s = useLoad(async () => {
    const doc = await pdfDoc(path)
    const first = await doc.getPage(1)
    const vp = first.getViewport({ scale: 1 })
    return { doc, n: doc.numPages, ratio: vp.height / vp.width }
  }, [path])
  if (s.loading) return <Loading />
  if (s.error) return <Failed error={s.error} />
  const { doc, n, ratio } = s.value
  return (
    <div className="pdf-pages">
      {Array.from({ length: n }, (_, i) => (
        <PdfPage key={i} doc={doc} n={i + 1} ratio={ratio} />
      ))}
    </div>
  )
}

function PdfPage({ doc, n, ratio }) {
  const box = useRef(null)
  const canvas = useRef(null)
  const [visible, setVisible] = useState(n <= 2)
  useEffect(() => {
    const el = box.current
    if (!el) return undefined
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  // One render at a time; a resize during a render draws again once it's done (at the new width).
  useEffect(() => {
    if (!visible) return undefined
    let task = null
    let alive = true
    let busy = false
    let again = false
    let drawnAt = 0
    const draw = async () => {
      if (busy) {
        again = true
        return
      }
      const el = box.current
      const c = canvas.current
      const w = el?.clientWidth
      if (!el || !c || !w || Math.abs(w - drawnAt) < 8) return
      busy = true
      try {
        const page = await doc.getPage(n)
        if (!alive) return
        const base = page.getViewport({ scale: 1 })
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
        const vp = page.getViewport({ scale: (w / base.width) * dpr })
        c.width = Math.round(vp.width)
        c.height = Math.round(vp.height)
        task = page.render({ canvasContext: c.getContext('2d'), viewport: vp })
        await task.promise
        drawnAt = w
      } catch {
        // cancelled or failed: the next resize tries again
      } finally {
        busy = false
        if (again && alive) {
          again = false
          draw()
        }
      }
    }
    draw()
    const ro = new ResizeObserver(() => draw())
    ro.observe(box.current)
    return () => {
      alive = false
      ro.disconnect()
      task?.cancel?.()
    }
  }, [visible, doc, n])
  return (
    <div className="pdf-page" ref={box} style={{ aspectRatio: `1 / ${ratio}` }}>
      <canvas ref={canvas} />
      <span className="pdf-page-n">{n}</span>
    </div>
  )
}
