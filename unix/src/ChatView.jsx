import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { shortName } from './Composer.jsx'
import { mediaUrl, mediaToGif, showMedia, openMedia, canShowMedia, canSaveMedia, saveMedia } from './ollama.js'
import { speak, stopSpeaking, onSpeechState } from './speech.js'
import { SpeakerIcon, StopIcon, UndoIcon, TerminalIcon, TrashIcon } from './Icons.jsx'
import { ReactionGif } from './GifViews.jsx'
import { findGif } from './themeGifs.js'
import { WebSteps, WebSources } from './WebSearch.jsx'
import { MessageFiles, FileSteps } from './Attachments.jsx'
import { mathDollars } from './mathText.js'
import { TypingMark } from './ThemeArt.jsx'

// How close to the bottom (px) still counts as "at the bottom" for auto-scroll.
const FOLLOW_SLACK = 48

export const MD_PLUGINS = { remark: [remarkGfm, remarkMath], rehype: [[rehypeKatex, { throwOnError: false, strict: 'ignore' }]] }

// reactions: { theme, gifs } of the current theme, or null when in-chat GIFs are off.
export default function ChatView({ chat, generating, warming, waiting, followUps = [], onCancelFollowUp, mediaProgress, voice, reactions, onPreview, onApprove, onUndo, inProject }) {
  const bottomRef = useRef(null)
  const [reading, setReading] = useState({ key: null, state: 'idle' })
  useEffect(() => {
    return onSpeechState(setReading)
  }, [])
  const last = chat.messages[chat.messages.length - 1]

  // Follow the reply as it streams in, but only while the reader is at the bottom: scrolling up stops
  // following, scrolling back down to the bottom starts it again. Sending a message or opening a chat
  // always jumps to the bottom.
  const followRef = useRef(true)
  const scroller = () => bottomRef.current?.closest('.chat-scroll')
  const toBottom = () => {
    const el = scroller()
    if (el && followRef.current) el.scrollTop = el.scrollHeight // instant: smooth scrolling fights the reader
  }
  useEffect(() => {
    const el = scroller()
    if (!el) return undefined
    const onScroll = () => {
      followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_SLACK
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [chat.id])
  useEffect(() => {
    followRef.current = true
  }, [chat.id, chat.messages.length])
  useEffect(toBottom, [chat.id, chat.messages.length, last?.content, last?.thinking, last?.media?.length, last?.web, last?.fileSteps, last?.outputs, last?.changes, last?.approval, waiting, followUps.length])

  return (
    <div className="messages">
      {chat.messages.map((m, i) => {
        const isLast = i === chat.messages.length - 1
        return (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'assistant' && m.fileSteps && <FileSteps steps={m.fileSteps} busy={generating && isLast} />}
            {m.role === 'assistant' && m.web && <WebSteps web={m.web} busy={generating && isLast} />}
            {m.role === 'assistant' && m.thinking && (
              <details className="thinking">
                <summary>Thinking</summary>
                <pre>{m.thinking}</pre>
              </details>
            )}
            {m.role === 'assistant' && isLast && waiting && (
              <div className="queue-line" role="status">
                <span className="spinner" /> {waiting}
              </div>
            )}
            {m.role === 'assistant' && isLast && waiting ? null : m.role === 'assistant' && m.kind ? (
              <MediaReply
                m={m}
                busy={generating && isLast}
                progress={isLast ? mediaProgress : null}
                onLoaded={() => isLast && toBottom()}
              />
            ) : m.role === 'assistant' ? (
              <div className="md">
                {m.content ? (
                  <ReactMarkdown remarkPlugins={MD_PLUGINS.remark} rehypePlugins={MD_PLUGINS.rehype}>
                    {mathDollars(m.content)}
                  </ReactMarkdown>
                ) : (
                  generating &&
                  isLast && (
                    <>
                      {warming && (
                        <div className="warming">
                          <span className="spinner" /> Loading the model. This can take up to a minute…
                        </div>
                      )}
                      <TypingMark />
                    </>
                  )
                )}
                {m.web && !(generating && isLast && !m.content) && <WebSources web={m.web} />}
                <MessageFiles files={m.outputs} outputs onOpen={onPreview} />
                {m.changes?.length > 0 && <FolderChanges changes={m.changes} busy={generating && isLast} onUndo={(ids) => onUndo?.(i, ids)} onPreview={onPreview} />}
                {m.approval && generating && isLast && <ApprovalCard inProject={inProject} q={m.approval} onAnswer={onApprove} />}
                {m.stopped && <div className="meta">Stopped</div>}
                {m.gif && reactions && m.gif.theme === reactions.theme && (
                  <ReactionGif
                    path={findGif(reactions.gifs, m.gif.file)?.path}
                    onLoad={() => isLast && toBottom()}
                  />
                )}
              </div>
            ) : (
              <>
                <MessageFiles files={m.files} onOpen={onPreview} />
                {m.content && <div className="user-text">{m.content}</div>}
              </>
            )}
            {m.role === 'assistant' && m.model && (
              <div className="meta">
                {voice?.ready && !m.kind && m.content && !(generating && isLast) && (
                  <ReadAloud
                    keyId={`${chat.id}:${i}`}
                    text={m.content}
                    reading={reading}
                    voice={voice}
                  />
                )}
                {m.modelName || shortName(m.model)}
                {m.tps ? ` · ${m.tps.toFixed(0)} tok/s` : ''}
                {m.took ? ` · made in ${m.took} s` : ''}
              </div>
            )}
          </div>
        )
      })}
      {/* Sent while this chat was still answering: they go out one after another. */}
      {followUps.map((f, n) => (
        <div key={f.key} className="msg user follow-up">
          <MessageFiles files={f.files} onOpen={onPreview} />
          {f.text && <div className="user-text">{f.text}</div>}
          <div className="queue-line">
            {n === 0 ? 'Queued: sent after this reply' : `Queued: number ${n + 1} after this reply`}
            <button className="linkish" onClick={() => onCancelFollowUp(f.key)}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <div ref={bottomRef} />
    </div>
  )
}

// What a reply changed in the working folder, each with Undo (and Undo all).
function FolderChanges({ changes, busy, onUndo, onPreview }) {
  // One line per file: its first change decides "created" vs "changed"; undo takes all of its changes back.
  const byFile = []
  for (const c of changes) {
    const f = byFile.find((x) => x.rel === c.rel)
    if (f) {
      f.ids.push(c.id)
      f.undone = f.undone && c.undone
      if (c.action === 'deleted') f.action = 'deleted'
      if (c.path) f.path = c.path
    } else byFile.push({ ...c, ids: [c.id], undone: !!c.undone })
  }
  const open = byFile.filter((f) => !f.undone)
  const label = { created: 'new', changed: 'changed', deleted: 'deleted' }
  return (
    <div className="folder-changes">
      <div className="folder-changes-head">
        <span>
          Changed in the working folder · {byFile.length} file{byFile.length === 1 ? '' : 's'}
        </span>
        {!busy && open.length > 1 && (
          <button className="ghost small-btn" onClick={() => onUndo(open.flatMap((f) => f.ids))}>
            <UndoIcon width={13} height={13} /> Undo all
          </button>
        )}
      </div>
      {byFile.map((f) => (
        <div key={f.rel} className={`folder-change ${f.undone ? 'undone' : ''}`}>
          {f.path && f.action !== 'deleted' && !f.undone ? (
            <button className="linkish" onClick={() => onPreview?.({ name: f.rel.split('/').pop(), path: f.path, kind: f.kind || 'text' })}>
              {f.rel}
            </button>
          ) : (
            <span>{f.rel}</span>
          )}
          <span className={`tag ${f.action}`}>{f.undone ? 'undone' : label[f.action] || f.action}</span>
          {!busy && !f.undone && (
            <button className="ghost small-btn" title="Put this file back the way it was" onClick={() => onUndo(f.ids)}>
              <UndoIcon width={13} height={13} /> Undo
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

// The AI wants to run a command or delete something: the user decides.
function ApprovalCard({ q, onAnswer, inProject }) {
  return (
    <div className="approval-card" role="alertdialog">
      {q.type === 'run' ? (
        <>
          <div className="approval-title">
            <TerminalIcon width={16} height={16} /> Run this command in the working folder?
          </div>
          <pre className="approval-command">{q.command}</pre>
          <div className="dim small">It can do anything you could do on this PC. Only run it if it looks right.</div>
        </>
      ) : (
        <>
          <div className="approval-title">
            <TrashIcon width={16} height={16} /> Delete this from the working folder?
          </div>
          <pre className="approval-command">{q.path}</pre>
          <div className="dim small">A copy is kept, so it can be undone.</div>
        </>
      )}
      <div className="approval-actions">
        <button className="primary" onClick={() => onAnswer('yes')}>
          {q.type === 'run' ? 'Run' : 'Delete'}
        </button>
        <button className="ghost" onClick={() => onAnswer('no')}>
          {q.type === 'run' ? 'Don’t run' : 'Keep it'}
        </button>
        {q.type === 'run' && (
          <button className="ghost" title={`Run this exact command without asking in this ${inProject ? 'project' : 'chat'} from now on`} onClick={() => onAnswer('always')}>
            Always allow in this {inProject ? 'project' : 'chat'}
          </button>
        )}
      </div>
    </div>
  )
}

// Speaker button on a reply: read it aloud / stop.
function ReadAloud({ keyId, text, reading, voice }) {
  const mine = reading.key === keyId
  const active = mine && (reading.state === 'loading' || reading.state === 'playing')
  return (
    <>
      <button
        className={`read-aloud ${active ? 'on' : ''}`}
        title={active ? 'Stop reading' : 'Read aloud'}
        onClick={() => (active ? stopSpeaking() : speak(text, { key: keyId, sid: voice.sid, speed: voice.speed }))}
      >
        {active ? <StopIcon width={13} height={13} /> : <SpeakerIcon width={14} height={14} />}
        {mine && reading.state === 'loading' && <span>Preparing…</span>}
      </button>
      {mine && reading.state === 'error' && <span className="bad"> {reading.error} </span>}
    </>
  )
}

const STAGES = {
  starting: 'Starting the image engine… (the first time takes up to a minute)',
  queued: 'Loading the model…',
  running: 'Working…',
}

// An image/video reply: progress while generating, then the result with file actions.
function MediaReply({ m, busy, progress, onLoaded }) {
  const [gif, setGif] = useState(null) // { busy } | { path } | { error }

  async function makeGif(p) {
    setGif({ busy: true })
    const r = await mediaToGif(p)
    setGif(r.ok ? { path: r.path } : { error: r.error })
  }

  if (m.error) return <div className="media-error">{m.error}</div>
  if (!m.media?.length) {
    if (!busy) return <div className="meta">{m.stopped ? 'Stopped' : 'Not finished'}</div>
    const p = progress || {}
    const pct = p.stage === 'sampling' && p.max ? Math.round((p.value / p.max) * 100) : null
    return (
      <div className="media-progress">
        <div className="small">
          {m.kind === 'video' ? 'Making a video' : 'Making an image'} ·{' '}
          {pct !== null ? `step ${p.value} of ${p.max}` : STAGES[p.stage] || STAGES.starting}
        </div>
        <div className="bar">
          <div className={`bar-fill ${pct === null ? 'indeterminate' : ''}`} style={{ width: pct === null ? '30%' : `${pct}%` }} />
        </div>
        {m.kind === 'video' && <div className="dim small">Videos take several minutes.</div>}
      </div>
    )
  }
  return (
    <div className="media-reply">
      {m.media.map((f) =>
        f.type === 'video' ? (
          <video
            key={f.path}
            className="media-item"
            src={mediaUrl(f.path)}
            controls
            loop
            autoPlay
            muted
            onLoadedData={onLoaded}
          />
        ) : (
          <img
            key={f.path}
            className="media-item"
            src={mediaUrl(f.path)}
            alt={m.prompt || 'Generated image'}
            onClick={() => openMedia(f.path)}
            onLoad={onLoaded}
          />
        )
      )}
      <div className="media-actions">
        {canSaveMedia && (
          <button className="ghost small-btn" onClick={() => saveMedia(m.media[0].path)}>
            Save
          </button>
        )}
        <button className="ghost small-btn" onClick={() => openMedia(m.media[0].path)}>
          Open
        </button>
        {canShowMedia && (
          <button className="ghost small-btn" onClick={() => showMedia(m.media[0].path)}>
            Show in folder
          </button>
        )}
        {m.kind === 'video' && !gif?.path && (
          <button className="ghost small-btn" disabled={gif?.busy} onClick={() => makeGif(m.media[0].path)}>
            {gif?.busy ? 'Making GIF…' : 'Save as GIF'}
          </button>
        )}
        {gif?.path && (
          <button className="ghost small-btn" onClick={() => (canShowMedia ? showMedia(gif.path) : saveMedia(gif.path))}>
            {canShowMedia ? 'GIF saved · Show' : 'Save GIF'}
          </button>
        )}
        {gif?.error && <span className="small bad">{gif.error}</span>}
      </div>
    </div>
  )
}
