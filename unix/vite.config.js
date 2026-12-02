import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Ollama runs locally on :11434. Proxying avoids CORS and keeps everything on this machine.
export default defineConfig({
  plugins: [react()],
  base: './', // relative asset paths so the packaged app can load dist/index.html from disk
  server: {
    host: '127.0.0.1',
    port: 5173,
    open: true,
    proxy: {
      '/ollama': {
        target: 'http://127.0.0.1:11434',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/ollama/, ''),
      },
    },
  },
})
