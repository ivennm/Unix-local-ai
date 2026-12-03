// Service worker for the phone or Mac copy of Unix (Mobile mode), registered in src/main.jsx.
// Pages always come from the PC. When the PC can't be reached (Unix closed, Mobile mode off, the PC asleep or
// offline), it shows a saved "Unix on your PC isn't running" page instead of a blank screen.
// Everything else (scripts, chats, chat replies, images) goes straight to the PC, untouched.
const CACHE = 'unix-offline-v1'
const OFFLINE = './offline.html'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll([OFFLINE, './apple-touch-icon.png']))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        // Tailscale answers 502–504 when it can't reach Unix on the PC.
        if (res.status >= 502 && res.status <= 504) return offline()
        return res
      })
      .catch(offline)
  )
})

const offline = () => caches.match(OFFLINE).then((r) => r || new Response('Unix on your PC isn’t running.', { status: 503 }))
