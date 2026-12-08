// Web search in the chat: the two tools the model gets while the globe is on, the instructions that keep its
// answers current, and the web toolset for the tool loop (src/agent.js). Runs on the PC and on a phone in
// Mobile mode; the searching itself always happens on the PC (electron/search.cjs).
import { streamChat, webSearch, webOpen } from './ollama.js'
import { abortable } from './agent.js'

export const WEB_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the web. Use it for anything recent or that changes: news, prices, versions, releases, schedules, ' +
        'weather, sports, people in their current roles. Returns up to 8 results with dates, and the text of the top pages.',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string', description: 'Search words, as you would type them into a search engine.' },
          recency: {
            type: 'string',
            enum: ['any', 'day', 'week', 'month', 'year'],
            description: 'Only results from this period. Use day or week for "latest", "today", "this week", news and prices.',
          },
          kind: { type: 'string', enum: ['web', 'news'], description: 'news for news events and headlines, otherwise web.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_page',
      description: 'Open a web page from the search results and read its main text, when the short extract is not enough.',
      parameters: {
        type: 'object',
        required: ['url'],
        properties: { url: { type: 'string', description: 'The page address, from a web_search result.' } },
      },
    },
  },
]

const today = (now) => {
  const date = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `Today is ${date}, ${time} local time.`
}

// Added to the system message while the globe is on. simple: Unix searched already (models without tool calling).
export function webInstructions({ simple = false, now = new Date() } = {}) {
  const common =
    'Your training ended before today, so anything that may have changed since (news, prices, versions, releases, ' +
    'schedules, people in their roles) must come from the web, not from memory. Results and pages show their dates: ' +
    'prefer recent ones, say how recent your information is, and say so when sources are old or disagree. ' +
    'Mention the sites you used by name. Never invent sources or details that are not in the results.'
  if (simple) {
    return `${today(now)} ${common} Unix searched the web for the user's message; the results are below. Use them when they help, and ignore them when the question doesn't need them.`
  }
  return (
    `${today(now)} You can search the web with web_search and read pages with open_page. ${common} ` +
    'Search when the question is about something current or something you are unsure of; for maths, writing, code ' +
    'and things that do not change, answer directly without searching. For "latest", "today" or news questions set ' +
    'recency (day or week) and kind news, and leave dates out of the search words (recency already does that). web_search already includes the text of the top pages; open another page ' +
    'only when you need more. Search again with different words if the results miss the point. Keep it short: a few ' +
    'searches at most, then answer.'
  )
}

// ---------- What the model reads ----------

const fmtDate = (d) => d || 'date unknown'

export function searchToText(r, { pageChars }) {
  if (!r.ok) return `Search failed: ${r.error}`
  const lines = [`Results for "${r.query}"${r.recency !== 'any' ? ` (past ${r.recency})` : ''}${r.kind === 'news' ? ' [news]' : ''}:`]
  if (r.note) lines.push(r.note)
  r.results.forEach((x, i) => {
    lines.push(`${i + 1}. ${x.title}\n   ${x.url}\n   ${fmtDate(x.date)} · ${x.site}${x.snippet ? `\n   ${x.snippet}` : ''}`)
  })
  for (const p of r.pages || []) {
    lines.push(`\n--- Page: ${p.title} (${p.site}, ${fmtDate(p.date)}${p.updated ? `, updated ${p.updated}` : ''})\n${p.url}\n${p.text.slice(0, pageChars)}`)
  }
  return lines.join('\n')
}

export function pageToText(p, { pageChars }) {
  if (!p.ok) return `Could not open ${p.url}: ${p.error}`
  const text = p.text.length > pageChars ? p.text.slice(0, pageChars) + ' …' : p.text
  return `Page: ${p.title} (${p.site}, ${fmtDate(p.date)}${p.updated ? `, updated ${p.updated}` : ''})\n${p.url}\n\n${text}`
}

// Past replies keep their sources (not the page text), so follow-up questions can refer to them.
export function withSources(m) {
  const src = m.web?.sources || []
  if (!src.length) return m.content
  return `${m.content}\n\n[Sources used: ${src.map((s) => `${s.title || s.site} — ${s.url}${s.date ? ` (${s.date})` : ''}`).join('; ')}]`
}

// ---------- The loop ----------

// Budgets: models with less context (8K) get fewer rounds and shorter page text, so nothing has to reload.
export function webBudget(num_ctx) {
  return num_ctx >= 16384
    ? { rounds: 5, searches: 6, opens: 3, pageChars: 6000, excerptChars: 1500, read: 2 }
    : { rounds: 3, searches: 3, opens: 1, pageChars: 2500, excerptChars: 900, read: 1 }
}

// "weather Paris December 7 2026" → "weather Paris". Only today's full date (in the usual spellings) is removed.
export function withoutToday(query, now = new Date()) {
  const y = now.getFullYear()
  const d = now.getDate()
  const m = now.toLocaleDateString('en-GB', { month: 'long' })
  const mon = m.slice(0, 3)
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(d).padStart(2, '0')
  const month = `(?:${m}|${mon}\\.?)`
  const day = `${d}(?:st|nd|rd|th)?`
  const forms = [
    `${month}\\s+${day},?\\s+${y}`, // December 7, 2026
    `${day}\\s+${month},?\\s+${y}`, // 7 December 2026
    `${y}-${mm}-${dd}`,
    `${mm}/${dd}/${y}`,
    `${dd}/${mm}/${y}`,
  ]
  return String(query)
    .replace(new RegExp(`\\b(?:${forms.join('|')})\\b`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const siteOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return u
  }
}


/**
 * The web toolset for the tool loop (src/agent.js). Keeps the reply's web activity and calls onWeb(copy) whenever
 * it changes:
 *   { steps: [{ type: 'search'|'open', label, state: 'running'|'done'|'error', detail }], sources: [{ title, url, site, date }] }
 */
export function createWebToolset({ num_ctx, signal, onWeb }) {
  const b = webBudget(num_ctx)
  const web = { steps: [], sources: [] }
  const emit = () => onWeb({ ...web })
  const pushStep = (step) => {
    web.steps = [...web.steps, step]
    emit()
    return web.steps.length - 1
  }
  const setStep = (i, patch) => {
    web.steps = web.steps.map((s, j) => (j === i ? { ...s, ...patch } : s))
    emit()
  }
  const addSources = (pages) => {
    const have = new Set(web.sources.map((s) => s.url))
    const add = pages.filter((p) => p.ok && !have.has(p.url)).map((p) => ({ title: p.title, url: p.url, site: p.site, date: p.date || null }))
    if (add.length) web.sources = [...web.sources, ...add]
  }

  async function runSearch({ query: raw, recency, kind }) {
    // Models like to add today's date to the search words, which finds pages that merely mention the date.
    const query = withoutToday(raw) || raw
    const i = pushStep({ type: 'search', label: query, recency, kind, state: 'running' })
    const r = await abortable(webSearch({ query, recency, kind, read: b.read }), signal)
    setStep(i, r.ok ? { state: 'done', detail: `${r.results.length} results` } : { state: 'error', detail: r.error })
    if (r.ok) {
      addSources(r.pages || [])
      // Nothing could be read: show the top results as sources instead.
      if (!r.pages?.length) addSources(r.results.slice(0, 3).map((x) => ({ ...x, ok: true })))
      emit()
    }
    return searchToText(r, { pageChars: b.excerptChars })
  }

  let searches = 0
  let opens = 0
  async function run(name, a) {
    if (name === 'web_search' && a.query) {
      return ++searches > b.searches
        ? `Search limit reached for this reply (${b.searches}). Answer with what you have.`
        : runSearch({ query: String(a.query), recency: a.recency, kind: a.kind })
    }
    if (name === 'open_page' && a.url) {
      if (++opens > b.opens) return `Page limit reached for this reply (${b.opens}). Answer with what you have.`
      const i = pushStep({ type: 'open', label: siteOf(String(a.url)), url: String(a.url), state: 'running' })
      const p = await abortable(webOpen(String(a.url)), signal)
      setStep(i, p.ok ? { state: 'done', detail: p.title } : { state: 'error', detail: p.error })
      addSources([p])
      emit()
      return pageToText(p, { pageChars: b.pageChars })
    }
    return `Missing arguments. Use web_search {query} or open_page {url}.`
  }

  return { tools: WEB_TOOLS, run, runSearch, rounds: b.rounds }
}

/**
 * Simple mode, for models without tool calling: search the user's own words once, put the results in front of the
 * question, then answer. messages must already hold webInstructions({ simple: true }).
 */
export async function chatWithWebSimple({ model, messages, num_ctx, signal, userText, onUpdate }) {
  const set = createWebToolset({ num_ctx, signal, onWeb: (web) => onUpdate({ web }) })
  const text = await set.runSearch({ query: String(userText || '').slice(0, 200), recency: 'any', kind: 'web' })
  const msgs = messages.map((m) => ({ ...m }))
  msgs.splice(msgs.length - 1, 0, { role: 'system', content: `Web search results:\n\n${text}` })
  let content = ''
  let thinking = ''
  return streamChat({
    model,
    messages: msgs,
    num_ctx,
    signal,
    onChunk: (c) => {
      content += c.content
      thinking += c.thinking
      onUpdate({ content, thinking })
    },
  })
}

