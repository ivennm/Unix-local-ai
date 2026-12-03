// Phone-sized screens (the copy a phone opens through Mobile mode, or any narrow window):
// the sidebar becomes a slide-out drawer, and on touch screens pulling down from the top reloads the page,
// so a new build of the interface on the PC shows up without closing the tab or home-screen app.
import { useEffect, useRef, useState } from 'react'

export const NARROW_QUERY = '(max-width: 720px)'

// True while the window is phone-width.
export function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW_QUERY).matches)
  useEffect(() => {
    const mq = matchMedia(NARROW_QUERY)
    const on = () => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return narrow
}

// Phone keyboards cover the bottom of the page without resizing it. While narrow, size the app to the
// part of the screen that's actually visible (--app-height / --app-top, used in styles.css), so the message
// box sits right above the keyboard.
export function useVisibleViewport(enabled) {
  useEffect(() => {
    const vv = window.visualViewport
    if (!enabled || !vv) return
    const root = document.documentElement
    const update = () => {
      root.style.setProperty('--app-height', `${vv.height}px`)
      root.style.setProperty('--app-top', `${vv.offsetTop}px`)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      root.style.removeProperty('--app-height')
      root.style.removeProperty('--app-top')
    }
  }, [enabled])
}

const TRIGGER = 70 // px of pull (after resistance) that reloads
const MAX = 110

// Nearest ancestor that actually scrolls vertically, or null.
function scroller(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n
  }
  return null
}

// Pull down from the top of the page to reload. Only starts when whatever is under the finger is already
// scrolled to the top, and never from inside the message box, a menu or the open drawer.
export function PullToRefresh() {
  const [pull, setPull] = useState(0)
  const [reloading, setReloading] = useState(false)
  const start = useRef(null) // { x, y } while a pull may be happening
  const pullRef = useRef(0)

  useEffect(() => {
    const set = (v) => {
      pullRef.current = v
      setPull(v)
    }
    const down = (e) => {
      if (e.touches.length !== 1) return (start.current = null)
      const t = e.target
      if (t.closest('textarea, input, select, .sidebar.drawer.open, .model-pop, .overlay, .loading-overlay')) return (start.current = null)
      const s = scroller(t)
      start.current = s && s.scrollTop > 0 ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY }
    }
    const move = (e) => {
      if (!start.current) return
      const dy = e.touches[0].clientY - start.current.y
      const dx = e.touches[0].clientX - start.current.x
      // Sideways or upward gestures aren't pulls.
      if (dy <= 0 || (pullRef.current === 0 && Math.abs(dx) > dy)) {
        if (dy < -4 || Math.abs(dx) > 12) start.current = null
        return set(0)
      }
      set(Math.min(MAX, dy * 0.5))
    }
    const up = () => {
      if (start.current && pullRef.current >= TRIGGER) {
        setReloading(true)
        set(TRIGGER)
        setTimeout(() => location.reload(), 150)
      } else set(0)
      start.current = null
    }
    document.addEventListener('touchstart', down, { passive: true })
    document.addEventListener('touchmove', move, { passive: true })
    document.addEventListener('touchend', up)
    document.addEventListener('touchcancel', up)
    return () => {
      document.removeEventListener('touchstart', down)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', up)
      document.removeEventListener('touchcancel', up)
    }
  }, [])

  if (!pull && !reloading) return null
  const ready = pull >= TRIGGER
  return (
    <div className="ptr" style={{ transform: `translate(-50%, ${pull - 44}px)` }} aria-live="polite">
      {reloading ? (
        <span className="spinner" />
      ) : (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ transform: `rotate(${ready ? 180 : (pull / TRIGGER) * 180}deg)` }}
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12l7 7 7-7" />
        </svg>
      )}
      <span>{reloading ? 'Refreshing…' : ready ? 'Release to refresh' : 'Pull to refresh'}</span>
    </div>
  )
}
