import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'

// Dev server only: theme GIFs for the plain-browser preview (npm run dev), where the Electron
// side that normally lists them isn't there. Serves build/theme-gifs read-only:
//   /__theme-gifs/list?id=<theme>          → { dir, inchat: [{ file, path, keywords }], outchat: [...] }
//   /__theme-gifs/<theme>/<kind>/<file>    → the image
const GIFS_DIR = path.resolve('build/theme-gifs')
const GIF_KINDS = ['inchat', 'outchat']
const GIF_EXT = /\.(gif|png|webp|jpe?g|apng)$/i
const THEME_ID = /^[a-z0-9-]+$/
const MIME = { gif: 'image/gif', png: 'image/png', apng: 'image/apng', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg' }

function devThemeGifs() {
  return {
    name: 'dev-theme-gifs',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__theme-gifs', (req, res, next) => {
        const url = new URL(req.url, 'http://x')
        if (url.pathname === '/list') {
          const id = url.searchParams.get('id') || ''
          if (!THEME_ID.test(id)) return next()
          const out = { dir: `build/theme-gifs/${id}` }
          for (const kind of GIF_KINDS) {
            const folder = path.join(GIFS_DIR, id, kind)
            const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => GIF_EXT.test(f)).sort() : []
            let keywords = {}
            try {
              keywords = JSON.parse(fs.readFileSync(path.join(folder, 'keywords.json'), 'utf8'))
            } catch {}
            out[kind] = files.map((file) => ({
              file,
              path: `/__theme-gifs/${id}/${kind}/${encodeURIComponent(file)}`,
              keywords: Array.isArray(keywords?.[file]) ? keywords[file].map(String) : [],
            }))
          }
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify(out))
        }
        const [, id, kind, raw] = url.pathname.split('/')
        const file = decodeURIComponent(raw || '')
        if (!THEME_ID.test(id || '') || !GIF_KINDS.includes(kind) || !GIF_EXT.test(file) || file !== path.basename(file)) return next()
        const p = path.join(GIFS_DIR, id, kind, file)
        if (!fs.existsSync(p)) return next()
        res.setHeader('Content-Type', MIME[file.split('.').pop().toLowerCase()] || 'application/octet-stream')
        fs.createReadStream(p).pipe(res)
      })
    },
  }
}

// Ollama runs locally on :11434. Proxying avoids CORS and keeps everything on this machine.
// `--mode app` (used by npm run app:dev) skips opening a browser tab, since Electron opens the window.
export default defineConfig(({ mode }) => ({
  plugins: [react(), devThemeGifs()],
  base: './', // relative asset paths so the packaged app can load dist/index.html from disk
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true, // Electron (app:dev) loads exactly this port
    open: mode !== 'app',
    proxy: {
      '/ollama': {
        target: 'http://127.0.0.1:11434',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/ollama/, ''),
      },
    },
  },
}))
