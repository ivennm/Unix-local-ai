import { useEffect, useState } from 'react'

// Color themes. Every theme has a light and a dark mode and opens in its `defaultMode` until the user
// flips it; after that each theme remembers its own mode.
// The page gets <html data-theme="<id>" data-mode="light|dark">. The colors are CSS variables:
//   default:  plain :root in styles.css (dark), light mode in src/themes/default.css
//   others:   src/themes/<id>.css (shapes shared by both modes, then one variable block per mode)
// To add a theme: add a CSS file (imported in main.jsx) and an entry here.
export const THEMES = [
  {
    id: 'default',
    name: 'Default',
    defaultMode: 'dark',
    description: 'Plain grey with blue accents.',
    modes: {
      dark: { background: '#1b1d22', swatches: ['#1b1d22', '#25282f', '#7aa2ff', '#e8eaef'] },
      light: { background: '#f6f7f9', swatches: ['#f6f7f9', '#ffffff', '#3d6bdc', '#1b1d22'] },
    },
  },
  {
    id: 'custard',
    name: 'Cute Pompompurin',
    defaultMode: 'light',
    description: 'Cream paper, denim blue and butter yellow with hand-drawn outlines.',
    modes: {
      light: { background: '#efe8dc', swatches: ['#efe8dc', '#5b7fae', '#f7dc93', '#8fb2a6', '#d9666b', '#2f2925'] },
      dark: { background: '#2a231e', swatches: ['#2a231e', '#3b4c63', '#f2cf6b', '#8fb2a6', '#ec8a86', '#e6d6ba'] },
    },
  },
  {
    id: 'sakura',
    name: 'Sakura',
    defaultMode: 'light',
    description: 'Blush pink, cream and sage, soft and hand-drawn. Dark mode is sakura at dusk.',
    modes: {
      light: { background: '#f9e4e6', swatches: ['#f9e4e6', '#fff6f4', '#e0788a', '#8cc3b0', '#8a6560'] },
      dark: { background: '#2b1d45', swatches: ['#2b1d45', '#452f68', '#ff8cc6', '#7fe0c0', '#ffe9a8'] },
    },
  },
  {
    id: 'sakura-night',
    name: 'Night Sakura',
    defaultMode: 'dark',
    description: 'Ink, moonlight and blossom pink. Light mode is ink on rice paper.',
    modes: {
      dark: { background: '#0e0d0f', swatches: ['#0e0d0f', '#1f1c21', '#ec4f9a', '#9a939c', '#f4f1ea'] },
      light: { background: '#f3f1ee', swatches: ['#f3f1ee', '#fbfaf8', '#d63b86', '#8f8890', '#151315'] },
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    defaultMode: 'dark',
    description: 'A city after rain: navy night, neon blue and magenta, lit windows. Light mode is Tokyo Night Day.',
    modes: {
      dark: { background: '#1a1b26', swatches: ['#1a1b26', '#24283b', '#7aa2f7', '#bb9af7', '#7dcfff', '#e0af68'] },
      light: { background: '#e1e2e7', swatches: ['#e1e2e7', '#ebecf0', '#2e7de9', '#9854f1', '#007197', '#343b58'] },
    },
  },
]

export const MODES = ['light', 'dark']

const KEY = 'unix.theme'
const MODES_KEY = 'unix.themeModes' // { [themeId]: 'light' | 'dark' }, only themes the user flipped

const read = (k, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? fallback
  } catch {
    return fallback
  }
}

export const findTheme = (id) => THEMES.find((t) => t.id === id) || THEMES[0]

export function savedTheme() {
  const id = read(KEY, 'default')
  return THEMES.some((t) => t.id === id) ? id : 'default'
}

// The theme's remembered mode, else its default.
export function savedMode(id) {
  const m = read(MODES_KEY, {})?.[id]
  return MODES.includes(m) ? m : findTheme(id).defaultMode
}

// Apply a theme (in its remembered mode, or `mode` if given, which is then remembered for that theme),
// and tell the window (title bar color) whether it's light or dark. → { theme, mode }
export function applyTheme(id, mode) {
  const theme = findTheme(id)
  if (MODES.includes(mode)) {
    localStorage.setItem(MODES_KEY, JSON.stringify({ ...read(MODES_KEY, {}), [theme.id]: mode }))
  }
  const m = savedMode(theme.id)
  const root = document.documentElement
  root.dataset.theme = theme.id
  root.dataset.mode = m
  localStorage.setItem(KEY, JSON.stringify(theme.id))
  window.unixAPI?.setTheme?.({ dark: m === 'dark', background: theme.modes[m].background })
  // detail stays the theme id: GIFs are per theme, shared by both modes.
  window.dispatchEvent(new CustomEvent('unix-theme', { detail: theme.id }))
  window.dispatchEvent(new CustomEvent('unix-theme-mode', { detail: { theme: theme.id, mode: m } }))
  return { theme: theme.id, mode: m }
}

// { theme, mode } that follows applyTheme calls from anywhere (Settings, the dev theme panel).
export function useThemeState() {
  const [state, setState] = useState(() => ({ theme: savedTheme(), mode: savedMode(savedTheme()) }))
  useEffect(() => {
    const on = (e) => setState(e.detail)
    window.addEventListener('unix-theme-mode', on)
    return () => window.removeEventListener('unix-theme-mode', on)
  }, [])
  return state
}
