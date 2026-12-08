// Theme GIFs on screen (picking rules are in themeGifs.js).
import { useEffect, useRef, useState } from 'react'
import { mediaUrl } from './ollama.js'
import { chooseOutchat, greetingGif, findGif, OUTCHAT_EVERY } from './themeGifs.js'
import { useLoopingGif } from './gifLoop.js'

// Dev browser preview serves GIFs over http (vite.config.js); the app reads them from disk.
const gifSrc = (p) => (p.startsWith('/__theme-gifs/') ? p : mediaUrl(p))

const filesKey = (gifs) => gifs.map((g) => g.file).join('|')

// Sidebar, between the chats and Settings. Changes every 15 minutes; while a reply is being written
// it shows a "busy" one (e.g. listening-to-music.gif) if the theme has one, then goes back.
export function OutchatGif({ gifs, busy }) {
  const [idle, setIdle] = useState(() => chooseOutchat(gifs))
  const [busyGif, setBusyGif] = useState(null)
  const key = filesKey(gifs)
  const gifsRef = useRef(gifs)
  gifsRef.current = gifs

  // New pick when the folder's contents change (keep the current one, or its twin after a light/dark
  // switch, if it's still there), and every 15 min.
  useEffect(() => {
    setIdle((cur) => (cur && findGif(gifsRef.current, cur.file)) || chooseOutchat(gifsRef.current))
    const t = setInterval(() => setIdle((cur) => chooseOutchat(gifsRef.current, { current: cur?.file })), OUTCHAT_EVERY)
    return () => clearInterval(t)
  }, [key])

  useEffect(() => {
    setBusyGif((cur) => (cur ? findGif(gifsRef.current, cur.file) : cur))
  }, [key])

  useEffect(() => {
    if (!busy) return setBusyGif(null)
    const b = chooseOutchat(gifsRef.current, { busy: true })
    setBusyGif(b && b.tags.some((t) => ['music', 'listening', 'thinking', 'typing', 'working', 'writing'].includes(t)) ? b : null)
  }, [busy])

  const g = busyGif || idle
  const src = useLoopingGif(g ? gifSrc(g.path) : null)
  if (!g) return null
  return <div className="outchat-gif">{src && <img src={src} alt="" draggable={false} />}</div>
}

// New-chat screen: a time-of-day GIF (morning.gif before noon…) above the greeting. Plays as the file says
// (often once), unlike the sidebar and reaction GIFs, which repeat.
export function GreetingGif({ gifs }) {
  const [g, setG] = useState(() => greetingGif(gifs))
  const key = filesKey(gifs)
  useEffect(() => {
    setG((cur) => (cur && findGif(gifs, cur.file)) || greetingGif(gifs))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (!g) return null
  return <img className="greeting-gif" src={gifSrc(g.path)} alt="" draggable={false} />
}

// Under an assistant reply, repeating. Hidden if the file was removed.
export function ReactionGif({ path, onLoad }) {
  const [broken, setBroken] = useState(false)
  const src = useLoopingGif(path ? gifSrc(path) : null)
  if (!path || broken || !src) return null
  return <img className="reaction-gif" src={src} alt="" draggable={false} onLoad={onLoad} onError={() => setBroken(true)} />
}
