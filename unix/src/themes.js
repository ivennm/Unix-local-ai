// Color themes. Each one is a block of CSS variables in styles.css (`:root[data-theme='<id>']`);
// "default" uses the plain :root values. To add a theme: add a CSS block and an entry here.
export const THEMES = [
  {
    id: 'default',
    name: 'Default',
    dark: true,
    description: 'Dark grey with blue accents.',
    swatches: ['#1b1d22', '#25282f', '#7aa2ff', '#e8eaef'],
  },
  {
    id: 'custard',
    name: 'Cute Pompompurin',
    dark: false,
    description: 'Cream paper, denim blue and butter yellow with hand-drawn outlines.',
    swatches: ['#efe8dc', '#5b7fae', '#f7dc93', '#8fb2a6', '#d9666b', '#2f2925'],
  },
]

const KEY = 'unix.theme'

export function savedTheme() {
  try {
    const id = JSON.parse(localStorage.getItem(KEY))
    return THEMES.some((t) => t.id === id) ? id : 'default'
  } catch {
    return 'default'
  }
}

// Apply a theme to the page, remember it, and tell the window (title bar color) whether it's light or dark.
export function applyTheme(id) {
  const theme = THEMES.find((t) => t.id === id) || THEMES[0]
  document.documentElement.dataset.theme = theme.id
  localStorage.setItem(KEY, JSON.stringify(theme.id))
  window.unixAPI?.setTheme?.({ dark: theme.dark, background: theme.swatches[0] })
  window.dispatchEvent(new CustomEvent('unix-theme', { detail: theme.id }))
  return theme.id
}
