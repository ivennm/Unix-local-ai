import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './styles.css'
import './themes/default.css'
import './themes/custard.css'
import './themes/sakura.css'
import './themes/sakura-night.css'
import './themes/tokyo-night.css'
import { applyTheme, savedTheme } from './themes.js'

// Before the first render, so the saved theme shows right away.
// Dev only: ?theme=sakura&mode=dark opens a theme directly (handy for previews and screenshots).
const q = import.meta.env.DEV ? new URLSearchParams(location.search) : null
applyTheme(q?.get('theme') || savedTheme(), q?.get('mode') || undefined)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
)

// Dev only (npm run dev / app:dev): a floating theme switcher on Ctrl+Shift+T. Not in the built app.
if (import.meta.env.DEV) {
  import('./DevThemePanel.jsx').then((m) => m.mount())
}

// Phone or Mac (Mobile mode): a service worker shows "Unix on your PC isn't running" instead of a blank page
// when the PC can't be reached (public/sw.js). Not in the desktop app.
if (window.unixRemote && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {})
}
