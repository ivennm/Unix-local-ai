// Web search for the chat: the only part of Unix that talks to the search engine (searxng.cjs) and opens web pages.
// webSearch(): asks the private SearXNG, cleans up and ranks the results, and reads the top pages.
// openPage(): loads a page in a hidden browser window and pulls out its main text (Mozilla Readability) and date.
// The page window uses its own in-memory session (no cookies are kept) and may only reach public addresses.
const { BrowserWindow, session } = require('electron')
const dns = require('node:dns/promises')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

const MAX_RESULTS = 8
const READ_TOP = 2 // pages read automatically with every search
const EXCERPT_CHARS = 1500 // of each page read with a search
const PAGE_CHARS = 6000 // of a page opened with open_page
const PAGE_TIMEOUT_MS = 15000
const SEARCH_TIMEOUT_MS = 12000
const CACHE_MS = 5 * 60 * 1000
const MAX_WINDOWS = 3

const READABILITY = fs.readFileSync(require.resolve('@mozilla/readability/Readability.js'), 'utf8')
const PARTITION = 'unix-web-pages' // no "persist:" prefix: kept in memory only
const SKIP_TYPES = new Set(['image', 'media', 'font', 'ping', 'cspReport'])
// Pages read with a "past day/week/…" search may be a little older than that, but not much.
const MAX_AGE_DAYS = { day: 7, week: 31, month: 120, year: 500 }
const PER_SITE = 2 // results from one site at most

// ---------- Addresses the page window may load ----------

// Loopback, private networks, link-local, carrier-grade NAT (Tailscale), multicast and reserved ranges.
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    )
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase()
    if (v === '::' || v === '::1') return true
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateIp(mapped[1])
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v)
  }
  return true
}

const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^\[|\]$/g, '').toLowerCase()
  } catch {
    return ''
  }
}
// Quick check usable for every request the page makes (no DNS lookup).
function blockedByName(u) {
  let url
  try {
    url = new URL(u)
  } catch {
    return true
  }
  // Inline content the page makes itself is fine; any other scheme (file:, ws:, …) is not.
  if (!['http:', 'https:'].includes(url.protocol)) return !['data:', 'blob:', 'about:'].includes(url.protocol)
  const h = hostOf(u)
  if (net.isIP(h)) return isPrivateIp(h)
  // Names that only mean something on this PC or the home network / tailnet.
  return !h.includes('.') || /(^|\.)(localhost|local|internal|lan|home|ts\.net)$/.test(h)
}
// Full check for the page itself: also resolves the name.
async function publicUrl(u) {
  if (blockedByName(u)) return false
  const h = hostOf(u)
  if (net.isIP(h)) return true
  try {
    const addrs = await dns.lookup(h, { all: true })
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address))
  } catch {
    return false
  }
}

let pageSession = null
function getPageSession() {
  if (pageSession) return pageSession
  const s = session.fromPartition(PARTITION, { cache: false })
  s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  s.setPermissionCheckHandler(() => false)
  s.on('will-download', (e) => e.preventDefault())
  // Only the page's text matters: skip pictures, video, fonts and tracking pings (faster, and fewer ad requests).
  s.webRequest.onBeforeRequest((details, cb) =>
    cb({ cancel: blockedByName(details.url) || SKIP_TYPES.has(details.resourceType) })
  )
  // A normal desktop browser's identity, without "Electron" or "Unix" in it.
  s.setUserAgent(s.getUserAgent().replace(/\s(Electron|unix)\/\S+/gi, ''))
  pageSession = s
  return s
}

// ---------- Opening a page ----------

let openWindows = 0
const waiting = []
async function slot() {
  if (openWindows < MAX_WINDOWS) {
    openWindows++
    return
  }
  await new Promise((r) => waiting.push(r))
  openWindows++
}
function release() {
  openWindows--
  waiting.shift()?.()
}

// Runs inside the page: Readability on a copy of the document, plus the publish date from the usual places.
const EXTRACT = `(() => {
  ${READABILITY}
  const meta = (sel) => document.querySelector(sel)?.getAttribute('content') || ''
  let date = meta('meta[property="article:published_time"]') || meta('meta[name="article:published_time"]') ||
    meta('meta[itemprop="datePublished"]') || meta('meta[name="date"]') || meta('meta[name="pubdate"]') ||
    meta('meta[name="parsely-pub-date"]') || meta('meta[name="dc.date"]') || meta('meta[name="DC.date.issued"]') || ''
  let modified = meta('meta[property="article:modified_time"]') || meta('meta[property="og:updated_time"]') || ''
  if (!date) {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const walk = (o) => {
          if (!o || typeof o !== 'object' || date) return
          if (o.datePublished) { date = String(o.datePublished); modified = modified || String(o.dateModified || '') }
          for (const v of Object.values(o)) walk(v)
        }
        walk(JSON.parse(s.textContent))
      } catch {}
    }
  }
  if (!date) date = document.querySelector('time[datetime]')?.getAttribute('datetime') || ''
  // Text inside web components (shadow DOM), which Readability and innerText can't see. MSN articles live there.
  const deepText = (root) => {
    let out = ''
    const walk = (n) => {
      if (n.nodeType === 3) { out += n.textContent; return }
      if (n.nodeType !== 1 && n.nodeType !== 11) return
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|NAV|FOOTER|svg)$/i.test(n.nodeName)) return
      if (n.shadowRoot) walk(n.shadowRoot)
      for (const c of n.childNodes) walk(c)
      if (/^(P|DIV|LI|H[1-6]|BR|SECTION|ARTICLE|TR)$/.test(n.nodeName)) out += '\\n'
    }
    walk(root)
    return out
  }
  let article = null
  try { article = new Readability(document.cloneNode(true), { charThreshold: 300 }).parse() } catch {}
  let text = (article && article.textContent && article.textContent.trim().length > 200 ? article.textContent : document.body?.innerText || '')
  if (text.trim().length < 500 && document.body && [...document.querySelectorAll('*')].some((e) => e.shadowRoot)) {
    const deep = deepText(document.body)
    if (deep.trim().length > text.trim().length) text = deep
  }
  return {
    title: (article && article.title) || document.title || '',
    site: (article && article.siteName) || meta('meta[property="og:site_name"]') || '',
    byline: (article && article.byline) || '',
    date, modified,
    text: text.replace(/[ \\t\\u00a0]+/g, ' ').replace(/\\s*\\n\\s*/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim(),
  }
})()`

/**
 * Load a page and return its main text. Never throws: { ok, url, title, site, date, text, error }.
 * maxChars: how much text to keep. timeoutMs: give up loading after this (whatever has loaded is still read).
 */
async function openPage(rawUrl, { maxChars = PAGE_CHARS, timeoutMs = PAGE_TIMEOUT_MS } = {}) {
  const url = String(rawUrl || '').trim()
  if (!/^https?:\/\//i.test(url)) return { ok: false, url, error: 'Only http(s) web addresses can be opened.' }
  if (/\.(pdf|zip|exe|msi|dmg|mp4|mp3|docx?|xlsx?|pptx?)(\?|#|$)/i.test(url)) {
    return { ok: false, url, error: 'That address is a file, not a web page.' }
  }
  if (!(await publicUrl(url))) return { ok: false, url, error: 'Unix only opens public web pages (not this PC or the home network).' }

  await slot()
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      session: getPageSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      images: false,
      spellcheck: false,
      backgroundThrottling: false,
      autoplayPolicy: 'user-gesture-required',
    },
  })
  const wc = win.webContents
  wc.setAudioMuted(true)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e, to) => blockedByName(to) && e.preventDefault())
  wc.on('will-redirect', (e, to) => blockedByName(to) && e.preventDefault())
  wc.on('select-client-certificate', (e, _u, _l, cb) => {
    e.preventDefault()
    cb()
  })
  wc.on('login', (e, _d, _a, cb) => {
    e.preventDefault()
    cb()
  })

  try {
    let loadError = null
    const loaded = new Promise((resolve) => {
      wc.once('did-finish-load', resolve)
      wc.once('did-fail-load', (_e, code, desc, _u, mainFrame) => {
        if (mainFrame && code !== -3) loadError = desc || `error ${code}`
        resolve()
      })
    })
    wc.loadURL(url).catch(() => {})
    await Promise.race([loaded, new Promise((r) => setTimeout(r, timeoutMs))])
    if (loadError && !wc.getURL().startsWith('http')) return { ok: false, url, error: `Could not open the page (${loadError}).` }
    // Pages built with JavaScript often fill in their text just after the load event.
    await new Promise((r) => setTimeout(r, 600))
    const page = await Promise.race([
      wc.executeJavaScript(EXTRACT, true),
      new Promise((_r, reject) => setTimeout(() => reject(new Error('The page took too long to read.')), 5000)),
    ])
    const text = String(page?.text || '')
    if (text.length < 80) return { ok: false, url, title: page?.title || '', error: 'The page had no readable text (it may need a login or block automated visits).' }
    return {
      ok: true,
      url: wc.getURL() || url,
      title: String(page.title || '').trim(),
      site: String(page.site || '').trim() || hostOf(url).replace(/^www\./, ''),
      date: isoDate(page.date) || isoDate(page.modified) || null,
      updated: isoDate(page.modified) && isoDate(page.modified) !== isoDate(page.date) ? isoDate(page.modified) : null,
      text: text.length > maxChars ? text.slice(0, maxChars).replace(/\s+\S*$/, '') + ' …' : text,
      truncated: text.length > maxChars,
    }
  } catch (e) {
    return { ok: false, url, error: String(e.message || e) }
  } finally {
    if (!win.isDestroyed()) win.destroy()
    release()
    if (openWindows === 0) getPageSession().clearStorageData().catch(() => {})
  }
}

function isoDate(s) {
  if (!s) return null
  const d = new Date(s)
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 1995 || d.getTime() > Date.now() + 2 * 86400000) return null
  return d.toISOString().slice(0, 10)
}

// ---------- Searching ----------

const TRACKING = /^(utm_\w+|fbclid|gclid|msclkid|msockid|mc_cid|mc_eid|ref_src|igshid|si|ved|ei)$/i
function cleanUrl(u) {
  try {
    const url = new URL(u)
    url.hash = ''
    for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k)
    return url.toString()
  } catch {
    return u
  }
}
const sameKey = (u) => cleanUrl(u).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase()
// Results that aren't readable pages.
const SKIP = /\.(pdf|zip|exe|msi|dmg)(\?|$)|\/(login|signin|sign-in|account\/login)(\/|\?|$)|^https?:\/\/(accounts|login)\./i

/**
 * search: { getUrl: async () => SearXNG base URL (starts it if needed), onEngines(report) }
 */
function createWebSearch({ getUrl, onEngines = () => {} }) {
  const cache = new Map() // key → { at, value }
  const engines = {} // name → { ok: time, refused: time, reason }

  function noteEngines(data) {
    const now = Date.now()
    for (const r of data.results || []) for (const e of r.engines || [r.engine]) engines[e] = { ...engines[e], ok: now }
    for (const [e, reason] of data.unresponsive_engines || []) engines[e] = { ...engines[e], refused: now, reason: String(reason) }
    onEngines(engineReport())
  }
  const engineReport = () => JSON.parse(JSON.stringify(engines))

  async function searx(params) {
    const base = await getUrl()
    const qs = new URLSearchParams({ format: 'json', ...params })
    const r = await fetch(`${base}/search?${qs}`, { signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) })
    if (!r.ok) throw new Error(`The search engine answered HTTP ${r.status}.`)
    const data = await r.json()
    noteEngines(data)
    return data
  }

  /**
   * { query, recency: any|day|week|month|year, kind: web|news, read: how many top pages to read (default 2) }
   * → { ok, query, recency, kind, results: [{ title, url, site, snippet, date, engines }], pages: [openPage()…],
   *     note, error }
   */
  async function webSearch({ query, recency = 'any', kind = 'web', read = READ_TOP } = {}) {
    const q = String(query || '').trim().slice(0, 300)
    if (!q) return { ok: false, error: 'Empty search.' }
    const rec = ['day', 'week', 'month', 'year'].includes(recency) ? recency : 'any'
    const k = kind === 'news' ? 'news' : 'web'
    const key = `${q.toLowerCase()}|${rec}|${k}|${read}`
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value

    let note = ''
    try {
      const params = { q, safesearch: '1' }
      if (k === 'news') params.categories = 'news'
      if (rec !== 'any') params.time_range = rec
      let data = await searx(params)
      // Some engines ignore the time filter and others refused: fall back to all dates, ranked newest first.
      if (!data.results?.length && rec !== 'any') {
        const { time_range, ...rest } = params
        data = await searx(rest)
        if (data.results?.length) note = `No results were limited to the past ${rec}; these are from any date, so check the dates.`
      }
      // Few news results (often only one news engine answers): add web results from the same period.
      if (k === 'news' && (data.results?.length || 0) < 4) {
        const { categories, ...rest } = params
        const more = await searx(rest)
        if (more.results?.length) {
          if (!data.results?.length) note = 'No news results; these are ordinary web results.'
          data = { ...data, results: [...(data.results || []), ...more.results] }
        }
      }
      const results = rank(data.results || [], { fresh: rec !== 'any' || k === 'news' })
      if (!results.length) {
        const refused = (data.unresponsive_engines || []).map(([e]) => e)
        const value = {
          ok: false,
          query: q,
          error: refused.length
            ? `No results: the search engines didn't answer (${refused.join(', ')}). Try again in a few minutes.`
            : 'No results for that search.',
        }
        return value
      }

      // Read the top pages so the answer comes from the pages, not just the short snippets.
      const pages = read > 0 ? await readTop(results, read, MAX_AGE_DAYS[rec]) : []
      const value = { ok: true, query: q, recency: rec, kind: k, results, pages, note }
      cache.set(key, { at: Date.now(), value })
      for (const [ck, v] of cache) if (Date.now() - v.at > CACHE_MS) cache.delete(ck)
      return value
    } catch (e) {
      return { ok: false, query: q, error: e.name === 'TimeoutError' ? 'The search took too long.' : String(e.message || e) }
    }
  }

  // Merge duplicates (the same page found by several engines ranks higher), drop non-pages, prefer recent pages
  // when the question is about something current.
  function rank(raw, { fresh }) {
    const byKey = new Map()
    raw.forEach((r, i) => {
      if (!r.url || SKIP.test(r.url)) return
      const k = sameKey(r.url)
      const prev = byKey.get(k)
      const engs = r.engines || [r.engine].filter(Boolean)
      if (prev) {
        prev.engines = [...new Set([...prev.engines, ...engs])]
        prev.score += r.score || 0
        prev.date = prev.date || isoDate(r.publishedDate)
        if (!prev.snippet && r.content) prev.snippet = r.content
        return
      }
      byKey.set(k, {
        title: String(r.title || '').trim(),
        url: cleanUrl(r.url),
        site: hostOf(r.url).replace(/^www\./, ''),
        snippet: String(r.content || '').replace(/\s+/g, ' ').trim().slice(0, 300),
        date: isoDate(r.publishedDate),
        engines: engs,
        score: (r.score || 0) + 1 / (i + 1),
      })
    })
    const now = Date.now()
    const list = [...byKey.values()].map((r) => {
      let s = r.score * (1 + 0.15 * (r.engines.length - 1))
      if (fresh && r.date) {
        const days = (now - new Date(r.date).getTime()) / 86400000
        s *= days <= 2 ? 1.6 : days <= 7 ? 1.35 : days <= 31 ? 1.1 : days > 365 ? 0.7 : 1
      }
      return { ...r, score: s }
    })
    const perSite = {}
    return list
      .sort((a, b) => b.score - a.score)
      .filter((r) => (perSite[r.site] = (perSite[r.site] || 0) + 1) <= PER_SITE)
      .slice(0, MAX_RESULTS)
      .map(({ score, ...r }) => r)
  }

  // Read the first `n` results that open, trying a few more if some fail. maxAgeDays: when the model asked for
  // recent results, a page whose own date is far older than that is skipped (search engines' time filters are loose).
  async function readTop(results, n, maxAgeDays) {
    const out = []
    const queue = results.slice(0, n + 3)
    const tooOld = (p) => maxAgeDays && p.date && (Date.now() - new Date(p.date).getTime()) / 86400000 > maxAgeDays
    while (out.length < n && queue.length) {
      const batch = queue.splice(0, n - out.length)
      const pages = await Promise.all(batch.map((r) => openPage(r.url, { maxChars: EXCERPT_CHARS, timeoutMs: 9000 })))
      for (const p of pages) if (p.ok && !tooOld(p)) out.push(p)
    }
    return out
  }

  return { webSearch, openPage, engineReport }
}

module.exports = { createWebSearch, openPage, isPrivateIp, blockedByName }
