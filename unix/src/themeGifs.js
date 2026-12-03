// Theme GIFs: theme-gifs/<theme id>/{inchat,outchat}/ next to the images folder (electron/main.cjs).
//   outchat: one GIF in the sidebar, picked by time of day / what the app is doing, changed every 15 minutes.
//   inchat:  reactions under assistant replies, picked from keywords in what the user said, with cooldowns
//            so they don't show up every message. Also one time-of-day GIF on the new-chat screen.
// A GIF's keywords come from its file name (sad-shocked.gif → sad, shocked), the synonyms below and an
// optional keywords.json in its folder. Names of random characters (6a32b16….gif) have no keywords: "generic".
import { useEffect, useState } from 'react'
import { savedTheme } from './themes.js'
import { remote } from './remote.js'

const api = typeof window !== 'undefined' ? window.unixAPI : undefined

// ---------- Settings (Settings → Appearance) ----------

const PREFS_KEY = 'unix.gifs'
const DEFAULT_PREFS = { inchat: true, outchat: true }

export function gifPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY)) }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function setGifPrefs(patch) {
  const next = { ...gifPrefs(), ...patch }
  localStorage.setItem(PREFS_KEY, JSON.stringify(next))
  window.dispatchEvent(new CustomEvent('unix-gif-prefs', { detail: next }))
  return next
}

export function useGifPrefs() {
  const [prefs, setPrefs] = useState(gifPrefs)
  useEffect(() => {
    const on = (e) => setPrefs(e.detail)
    window.addEventListener('unix-gif-prefs', on)
    return () => window.removeEventListener('unix-gif-prefs', on)
  }, [])
  return prefs
}

export function useTheme() {
  const [theme, setTheme] = useState(savedTheme)
  useEffect(() => {
    const on = (e) => setTheme(e.detail)
    window.addEventListener('unix-theme', on)
    return () => window.removeEventListener('unix-theme', on)
  }, [])
  return theme
}

// ---------- Files ----------

export const initThemeGifs = (ids) => api?.initThemeGifs?.(ids)
export const openThemeGifs = (id) => api?.openThemeGifs?.(id)

// Words in file names that say nothing about the situation (character names, site names).
const NEUTRAL = new Set(['pom', 'purin', 'pompompurin', 'sanrio', 'emoji', 'doodle', 'tumblr', 'gif', 'the', 'and', 'for', 'with', 'to', 'of', 'in', 'on', 'at', 'my', 'is', 'it', 'me', 'an'])
const TIME_TAGS = new Set(['morning', 'afternoon', 'evening', 'night'])

// "sad-shocked.gif" → ['sad', 'shocked']; "morning2.gif" → ['morning']; "6a32b163….gif" → [].
export function tagsFromName(file) {
  return [
    ...new Set(
      file
        .replace(/\.[^.]+$/, '')
        .toLowerCase()
        .split(/[\s_\-.]+/)
        .map((t) => t.replace(/\d+$/, ''))
        .filter((t) => /^[a-z]{2,}$/.test(t) && !NEUTRAL.has(t))
    ),
  ]
}

// Words that count as a match for a tag. The tag itself always counts (except "nice": too common alone).
const SYNONYMS = {
  morning: ['good morning', 'gm', 'woke up', 'just woke', 'breakfast', 'sunrise'],
  afternoon: ['good afternoon', 'lunch break'],
  evening: ['good evening', 'tonight'],
  night: ['good night', 'goodnight', 'gn', 'sleep', 'sleepy', 'bed', 'bedtime', 'tired'],
  hi: ['hello', 'hey', 'heya', 'hiya', 'yo', 'sup', 'howdy', 'greetings'],
  sad: ['upset', 'cry', 'crying', 'cried', 'depressed', 'unhappy', 'lonely', 'miss', 'missing', 'hurt', 'heartbroken', 'tears', 'sorrow', 'bad day', 'feel down', 'feeling down', 'broke up', 'passed away', 'died'],
  shocked: ['shock', 'omg', 'no way', 'unbelievable', 'cant believe', "can't believe"],
  angry: ['mad', 'furious', 'annoyed', 'annoying', 'hate', 'pissed', 'rage', 'frustrated', 'frustrating', 'irritated'],
  clap: ['congrats', 'congratulations', 'bravo', 'proud', 'passed', 'i won', 'we won', 'got the job', 'promoted', 'promotion', 'finished', 'achievement', 'well done', 'good job'],
  cute: ['adorable', 'aww', 'awww', 'kawaii', 'puppy', 'kitten'],
  heart: ['love', 'thanks', 'thank you', 'thank u', 'ty', 'appreciate', 'sweet', 'kind of you', '<3'],
  eating: ['eat', 'ate', 'food', 'hungry', 'starving', 'lunch', 'dinner', 'snack', 'meal', 'breakfast', 'cooking', 'cooked'],
  food: ['eat', 'ate', 'hungry', 'pizza', 'burger', 'cake', 'dessert', 'pudding', 'snack', 'recipe', 'cooking'],
  dance: ['dancing', 'party', 'celebrate', 'celebrating', 'yay'],
  outfit: ['clothes', 'dress', 'wearing', 'wore', 'shirt', 'shoes', 'jacket', 'fashion', 'my fit', 'new fit', 'look good', 'looks good'],
  oh: ['ohh', 'ohhh', 'i see', 'interesting'],
  ok: ['okay', 'okk', 'k', 'sure', 'alright', 'got it', 'sounds good', 'fine'],
  what: ['huh', 'wtf', 'confused', 'confusing', 'weird', 'wait what'],
  workout: ['gym', 'exercise', 'exercising', 'run', 'running', 'ran', 'lift', 'lifting', 'training', 'fitness', 'cardio', 'pushups', 'squats', 'sore'],
  wow: ['amazing', 'awesome', 'incredible', 'insane', 'cool', 'impressive', 'whoa', 'woah'],
  amazing: ['awesome', 'incredible', 'insane', 'impressive'],
  laughing: ['laugh', 'lol', 'lmao', 'lmfao', 'haha', 'hahaha', 'funny', 'hilarious', 'joke'],
  music: ['song', 'songs', 'playlist', 'album', 'concert', 'listening'],
  jump: ['excited', 'exciting', 'cant wait', "can't wait", 'hyped', 'yay'],
}
const NOT_ALONE = new Set(['nice', 'king', 'pom'])
// Common words that only mean a reaction in a short message ("ok", "what??"), not in "what is python".
const SHORT_ONLY = new Set(['ok', 'oh', 'what', 'okay', 'sure', 'fine', 'k', 'huh', 'cool', 'love', 'run', 'ran', 'miss', 'hate'])
const SHORT = 5

// Adds tags, generic flag and match words to the list main.cjs returns.
export function prepareGifs(list) {
  return (list || []).map((g) => {
    const tags = tagsFromName(g.file)
    const words = new Set(g.keywords.map((k) => k.toLowerCase().trim()).filter(Boolean))
    for (const t of tags) {
      if (!NOT_ALONE.has(t)) words.add(t)
      for (const s of SYNONYMS[t] || []) words.add(s)
    }
    return { ...g, tags: tags.length ? tags : g.keywords.length ? [g.file] : [], generic: !tags.length && !g.keywords.length, words: [...words] }
  })
}

// The current theme's GIFs; reloaded when the theme changes and when the window regains focus
// (so GIFs the user just dropped into the folder show up).
// On a phone or Mac in Mobile mode, the PC lists its GIF folders through the gateway (src/remote.js).
// In the plain-browser dev preview (no Electron), the Vite dev server lists build/theme-gifs instead.
const devListGifs = (theme) => fetch(`/__theme-gifs/list?id=${encodeURIComponent(theme)}`).then((r) => (r.ok ? r.json() : null))
const listGifs = api?.listThemeGifs
  ? (theme) => api.listThemeGifs(theme)
  : remote
    ? remote.listThemeGifs
    : import.meta.env.DEV
      ? devListGifs
      : null

export function useThemeGifs(theme, refresh = 0) {
  const [gifs, setGifs] = useState({ inchat: [], outchat: [] })
  useEffect(() => {
    if (!listGifs) return undefined
    let alive = true
    const load = () =>
      listGifs(theme)
        .then((r) => alive && setGifs({ dir: r?.dir, inchat: prepareGifs(r?.inchat), outchat: prepareGifs(r?.outchat) }))
        .catch(() => {})
    load()
    window.addEventListener('focus', load)
    return () => {
      alive = false
      window.removeEventListener('focus', load)
    }
  }, [theme, refresh])
  return gifs
}

// ---------- Picking ----------

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]

export function period(d = new Date()) {
  const h = d.getHours()
  return h >= 5 && h < 12 ? 'morning' : h < 17 && h >= 12 ? 'afternoon' : h >= 17 && h < 21 ? 'evening' : 'night'
}

const normalize = (text) =>
  ' ' +
  String(text)
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9'<]+/g, ' ')
    .trim() +
  ' '

// How often each keyword of each GIF shows up in the text. → Map(tag → hits)
function matchTags(text, gifs) {
  const t = normalize(text)
  const short = t.trim().split(' ').length <= SHORT
  const hits = new Map()
  for (const g of gifs) {
    for (const w of g.words) {
      if (!short && SHORT_ONLY.has(w)) continue
      const needle = ` ${w.replace(/[^a-z0-9'<]+/g, ' ').trim()} `
      if (needle.trim() === '') continue
      let n = 0
      for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + 1)) n++
      if (!n) continue
      // A word counts for the tags it came from: the tag itself or a synonym of it, else all of the GIF's tags.
      const owners = g.tags.filter((tag) => tag === w || SYNONYMS[tag]?.includes(w))
      for (const tag of owners.length ? owners : g.tags) hits.set(tag, Math.max(hits.get(tag) || 0, n))
    }
  }
  return hits
}

// True if every tag shares a keyword with the first one.
function sameTopic(tags) {
  const words = (t) => new Set([t, ...(SYNONYMS[t] || [])])
  const first = words(tags[0])
  return tags.slice(1).every((t) => [...words(t)].some((w) => first.has(w)))
}

const TOPIC_GAP = 4 // the same topic can come back after this many replies
const GENERIC_GAP = 4 // a generic GIF needs this many replies without any GIF
const GENERIC_CHANCE = 0.25

// Decide the reaction to the user's latest message.
//   history: the chat's messages up to and including that user message.
// → null (no GIF) | { gif } (keyword match was clear) | { ask: [gifs], fallback } (several topics: let the model pick)
export function chooseReaction({ history, text, gifs }) {
  if (!gifs?.length) return null
  const replies = history.filter((m) => m.role === 'assistant' && !m.kind)
  // Never two in a row.
  if (replies[replies.length - 1]?.gif) return null
  const recent = replies.slice(-TOPIC_GAP).map((m) => m.gif).filter(Boolean)
  const recentTags = new Set(recent.flatMap((g) => g.tags || []))
  const recentFiles = new Set(recent.map((g) => g.file))

  const hits = matchTags(text, gifs)
  if (hits.size) {
    // Same topic as a recent GIF: wait a few replies before reacting to it again.
    const tags = [...hits.keys()].filter((t) => !recentTags.has(t))
    if (!tags.length) return null
    const fits = gifs.filter((g) => g.tags.some((t) => tags.includes(t)) && !recentFiles.has(g.file))
    if (!fits.length) return null
    // One GIF covers everything that was said → simple. Prefer the ones that cover the most.
    const covering = fits.filter((g) => tags.every((t) => g.tags.includes(t)))
    if (covering.length) return { gif: pick(covering) }
    // Tags that share keywords are one topic (eating/food, wow/amazing).
    if (tags.length === 1 || sameTopic(tags)) return { gif: pick(fits) }
    // Several different topics: the model picks. Fallback: the most-mentioned topic.
    const top = tags.sort((a, b) => hits.get(b) - hits.get(a))[0]
    return { ask: fits, fallback: pick(fits.filter((g) => g.tags.includes(top))) }
  }

  // Nothing matched: a generic one now and then.
  const generic = gifs.filter((g) => g.generic && !recentFiles.has(g.file))
  if (!generic.length || replies.slice(-GENERIC_GAP).some((m) => m.gif)) return null
  return Math.random() < GENERIC_CHANCE ? { gif: pick(generic) } : null
}

// What gets saved on the message.
export const gifRef = (theme, g) => ({ theme, file: g.file, tags: g.tags })

// New-chat screen: a GIF for the time of day (e.g. morning.gif before noon), else a "hi" one.
export function greetingGif(gifs) {
  const p = period()
  const timed = gifs.filter((g) => g.tags.includes(p))
  if (timed.length) return pick(timed)
  const hi = gifs.filter((g) => g.tags.includes('hi'))
  return hi.length ? pick(hi) : null
}

const BUSY_TAGS = ['music', 'listening', 'thinking', 'typing', 'working', 'writing']
export const OUTCHAT_EVERY = 15 * 60 * 1000

// Sidebar GIF: while a reply is written, a "listening to music" one; otherwise prefer the time of day.
export function chooseOutchat(gifs, { busy, current } = {}) {
  if (!gifs?.length) return null
  const others = (list) => (list.length > 1 ? list.filter((g) => g.file !== current) : list)
  if (busy) {
    const b = gifs.filter((g) => g.tags.some((t) => BUSY_TAGS.includes(t)))
    if (b.length) return pick(b)
  }
  const p = period()
  // GIFs made for another time of day are left out.
  const ok = gifs.filter((g) => !g.tags.some((t) => TIME_TAGS.has(t) && t !== p))
  const timed = ok.filter((g) => g.tags.includes(p))
  if (timed.length && Math.random() < 0.6) return pick(others(timed))
  return ok.length ? pick(others(ok)) : null
}
