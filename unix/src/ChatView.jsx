import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { shortName } from './Composer.jsx'
import { mediaUrl, mediaToGif, showMedia, openMedia, canShowMedia, canSaveMedia, saveMedia } from './ollama.js'
import { speak, stopSpeaking, onSpeechState } from './speech.js'
import { SpeakerIcon, StopIcon } from './Icons.jsx'
import { ReactionGif } from './GifViews.jsx'

// How close to the bottom (px) still counts as "at the bottom" for auto-scroll.
const FOLLOW_SLACK = 48

// reactions: { theme, gifs } of the current theme, or null when in-chat GIFs are off.
export default function ChatView({ chat, generating, warming, mediaProgress, voice, reactions }) {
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
  useEffect(toBottom, [chat.id, chat.messages.length, last?.content, last?.thinking, last?.media?.length])

  return (
    <div className="messages">
      {chat.messages.map((m, i) => {
        const isLast = i === chat.messages.length - 1
        return (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'assistant' && m.thinking && (
              <details className="thinking">
                <summary>Thinking</summary>
                <pre>{m.thinking}</pre>
              </details>
            )}
            {m.role === 'assistant' && m.kind ? (
              <MediaReply
                m={m}
                busy={generating && isLast}
                progress={isLast ? mediaProgress : null}
                onLoaded={() => isLast && toBottom()}
              />
            ) : m.role === 'assistant' ? (
              <div className="md">
                {m.content ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                ) : (
                  generating &&
                  isLast && (
                    <>
                      {warming && (
                        <div className="warming">
                          <span className="spinner" /> The first message after opening Unix takes a bit longer while
                          the model loads. Please wait…
                        </div>
                      )}
                      <span className="cursor">▍</span>
                    </>
                  )
                )}
                {m.stopped && <div className="meta">Stopped</div>}
                {m.gif && reactions && m.gif.theme === reactions.theme && (
                  <ReactionGif
                    path={reactions.gifs.find((g) => g.file === m.gif.file)?.path}
                    onLoad={() => isLast && toBottom()}
                  />
                )}
              </div>
            ) : (
              <div className="user-text">{m.content}</div>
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
      <div ref={bottomRef} />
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
