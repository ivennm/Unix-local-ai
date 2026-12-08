// "Check for updates" (Settings → About). Only runs when the user clicks: no check at startup, nothing in
// the background. Uses electron-updater with the GitHub Releases set in package.json → build.publish:
// it reads latest.yml from the newest release, downloads the installer, checks its SHA-512, then installs it.
// An update replaces the whole app (interface + main process); engines, models, chats and settings are kept.
const { app } = require('electron')
const { autoUpdater } = require('electron-updater')

autoUpdater.autoDownload = false // only after the user clicks "Download"
autoUpdater.autoInstallOnAppQuit = false // only after the user clicks "Restart and update"
autoUpdater.logger = null
// Always follow normal releases. Otherwise a test build (e.g. 0.9.1-test.2) only looks for "test" releases and
// fails with "No published versions on GitHub".
autoUpdater.allowPrerelease = false

// For testing against a local folder instead of GitHub: UNIX_UPDATE_URL=http://127.0.0.1:8765/
if (process.env.UNIX_UPDATE_URL) {
  autoUpdater.forceDevUpdateConfig = true
  autoUpdater.setFeedURL({ provider: 'generic', url: process.env.UNIX_UPDATE_URL })
}

function createUpdater({ onStatus }) {
  // state: idle | checking | latest | available | downloading | ready | error | dev
  let status = { state: 'idle', current: app.getVersion() }
  const set = (patch) => {
    status = { ...status, ...patch }
    onStatus(status)
  }

  autoUpdater.on('update-available', (info) =>
    set({ state: 'available', version: info.version, notes: notesText(info.releaseNotes), date: info.releaseDate })
  )
  autoUpdater.on('update-not-available', () => set({ state: 'latest' }))
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent), bytes: p.total }))
  autoUpdater.on('update-downloaded', () => set({ state: 'ready' }))
  autoUpdater.on('error', (e) => set({ state: 'error', error: friendly(e) }))

  async function check() {
    if (!app.isPackaged && !process.env.UNIX_UPDATE_URL) {
      set({ state: 'dev' })
      return status
    }
    set({ state: 'checking', error: null })
    try {
      await autoUpdater.checkForUpdates()
    } catch (e) {
      set({ state: 'error', error: friendly(e) })
    }
    return status
  }

  async function downloadUpdate() {
    set({ state: 'downloading', percent: 0, error: null })
    try {
      await autoUpdater.downloadUpdate()
    } catch (e) {
      set({ state: 'error', error: friendly(e) })
    }
  }

  // Quits (engines stop as usual), runs the installer silently, then starts the new version. A moment later, so
  // the answer still reaches a phone that asked for it.
  function install() {
    if (status.state !== 'ready') return { ok: false, error: 'The update isn’t downloaded yet.' }
    set({ state: 'installing' })
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 800)
    return { ok: true }
  }

  return { check, download: downloadUpdate, install, getStatus: () => status }
}

function notesText(notes) {
  if (!notes) return ''
  const s = Array.isArray(notes) ? notes.map((n) => n.note).join('\n\n') : String(notes)
  return s.replace(/<[^>]+>/g, '').trim().slice(0, 2000)
}

function friendly(e) {
  const msg = String(e?.message || e)
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::ERR/i.test(msg)) return 'Could not reach GitHub. Check your internet connection.'
  if (/404|latest\.yml/i.test(msg)) return 'No release with update information was found yet.'
  if (/sha512|checksum/i.test(msg)) return 'The downloaded update was corrupted. Please try again.'
  return msg.split('\n')[0].slice(0, 300)
}

module.exports = { createUpdater }
