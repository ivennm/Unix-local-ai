// Dev-only theme switcher (loaded from main.jsx only when import.meta.env.DEV, so it is not in the
// built app). Ctrl+Shift+T shows/hides it. Inside it, ←/→ change theme and L/D pick the mode.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { THEMES, applyTheme, useThemeState } from './themes.js'

const OPEN_KEY = 'unix.dev.themePanel'

function Panel() {
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === '1')
  const { theme, mode } = useThemeState()

  useEffect(() => {
    localStorage.setItem(OPEN_KEY, open ? '1' : '0')
  }, [open])

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyT') {
        e.preventDefault()
        setOpen((o) => !o)
        return
      }
      if (!open || e.ctrlKey || e.metaKey || e.altKey) return
      const tag = document.activeElement?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const i = THEMES.findIndex((t) => t.id === theme)
      if (e.key === 'ArrowRight') applyTheme(THEMES[(i + 1) % THEMES.length].id)
      else if (e.key === 'ArrowLeft') applyTheme(THEMES[(i - 1 + THEMES.length) % THEMES.length].id)
      else if (e.key === 'l' || e.key === 'L') applyTheme(theme, 'light')
      else if (e.key === 'd' || e.key === 'D') applyTheme(theme, 'dark')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, theme])

  if (!open) return null
  return (
    <div style={S.panel}>
      <div style={S.head}>
        <strong>Theme preview</strong>
        <span style={S.hint}>dev only · ←/→ theme · L/D mode · Ctrl+Shift+T hide</span>
        <button style={S.x} onClick={() => setOpen(false)} title="Hide (Ctrl+Shift+T)">
          ×
        </button>
      </div>
      <div style={S.row}>
        {THEMES.map((t) => (
          <button key={t.id} style={{ ...S.btn, ...(t.id === theme ? S.on : null) }} onClick={() => applyTheme(t.id)}>
            {t.name}
          </button>
        ))}
      </div>
      <div style={S.row}>
        {['light', 'dark'].map((m) => (
          <button key={m} style={{ ...S.btn, ...(m === mode ? S.on : null) }} onClick={() => applyTheme(theme, m)}>
            {m === 'light' ? '☀ Light' : '☾ Dark'}
          </button>
        ))}
      </div>
    </div>
  )
}

// Fixed neutral styling so the panel stays readable whatever theme is showing.
const S = {
  panel: {
    position: 'fixed', right: 16, bottom: 16, zIndex: 10000, width: 340, padding: 12, borderRadius: 12,
    background: 'rgba(20, 20, 24, 0.92)', color: '#f2f2f5', font: '13px system-ui, -apple-system, sans-serif',
    boxShadow: '0 10px 40px rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.12)', backdropFilter: 'blur(6px)',
  },
  head: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 },
  hint: { flex: 1, color: '#a3a3ad', fontSize: 11 },
  x: { background: 'none', border: 'none', color: '#a3a3ad', fontSize: 18, lineHeight: 1, cursor: 'pointer', padding: 0 },
  row: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  btn: {
    padding: '5px 10px', borderRadius: 7, border: '1px solid rgba(255,255,255,0.18)', background: 'transparent',
    color: 'inherit', font: 'inherit', cursor: 'pointer',
  },
  on: { background: '#f2f2f5', color: '#141418', borderColor: '#f2f2f5' },
}

export function mount() {
  const el = document.createElement('div')
  el.id = 'dev-theme-panel'
  document.body.appendChild(el)
  createRoot(el).render(<Panel />)
  console.info('[dev] Theme preview panel: press Ctrl+Shift+T')
}
