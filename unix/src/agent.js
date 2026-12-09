// The tool loop (files-plan.md): the model answers, or asks for tools; Unix runs them and hands back the results,
// until it answers or runs out of rounds. Web search (webTools.js) and attachments (attachments.js) are toolsets in
// it; the working folder (step 4) will be another. Runs on the PC and on a phone in Mobile mode.
import { streamChat } from './ollama.js'

export class NoToolsError extends Error {}

// Resolves with the tool's answer, or rejects with AbortError as soon as Stop is pressed.
export function abortable(promise, signal) {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Stopped', 'AbortError'))
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

// Long tool work (reading files, writing code, command output) fills the context. Before each round, if the
// conversation is over ~65% of it, older tool results and older file contents in tool calls are shortened, oldest
// first; the last two tool results stay whole.
const approx = (m) =>
  Math.ceil(
    (String(m.content || '').length + JSON.stringify(m.tool_calls || '').length) / 3.5
  ) + (m.images?.length || 0) * 1100
function compact(msgs, num_ctx) {
  const limit = num_ctx * 0.65
  let total = msgs.reduce((n, m) => n + approx(m), 0)
  if (total <= limit) return
  const toolIdx = msgs.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0)
  const keep = new Set(toolIdx.slice(-2))
  for (let i = 0; i < msgs.length && total > limit; i++) {
    const m = msgs[i]
    if (m.role === 'tool' && !keep.has(i) && String(m.content).length > 500) {
      const before = approx(m)
      m.content = `${String(m.content).slice(0, 300)}\n…(shortened to save room; use the tool again if you need it)`
      if (m.images) delete m.images
      total -= before - approx(m)
    } else if (m.role === 'assistant' && m.tool_calls && !keep.has(i + 1)) {
      const before = approx(m)
      m.tool_calls = m.tool_calls.map((c) => ({
        ...c,
        function: {
          ...c.function,
          arguments: Object.fromEntries(
            Object.entries(c.function?.arguments || {}).map(([k, v]) =>
              typeof v === 'string' && v.length > 400 ? [k, `(${v.length} characters, not repeated here)`] : [k, v]
            )
          ),
        },
      }))
      total -= before - approx(m)
    }
  }
}

// Tool-call markup that ended up in the text instead of being read as a call.
const BROKEN_CALL = /<\/?tool_call>|<function=|<\/function>|<parameter=|<\/parameter>/
const BROKEN_CALL_ALL = /<\/?tool_call>|<function=[^>]*>|<\/function>|<parameter=[^>]*>|<\/parameter>/g

/**
 * toolsets: [{ tools: [Ollama tool definitions], run(name, args) → string | { content, images } }]
 * rounds: how many times the model may ask for tools before it must answer.
 * onUpdate({ content, thinking }) as the reply streams. Returns Ollama's stats for the final answer.
 * Throws NoToolsError if the model doesn't support tool calling (Ollama refuses the request).
 */
export async function chatWithTools({ model, messages, num_ctx, signal, toolsets, rounds = 5, onUpdate }) {
  const tools = toolsets.flatMap((t) => t.tools)
  const owner = new Map(toolsets.flatMap((t) => t.tools.map((d) => [d.function.name, t])))
  const msgs = messages.map((m) => ({ ...m }))
  let thinking = ''
  let retries = 3
  let usedTools = false
  let forceAnswer = false
  // Answer text the model wrote before calling a tool (a worked solution, then "here is the file too"): it stays.
  let kept = ''
  const show = (text) => (kept && text ? `${kept}\n\n${text}` : kept || text)

  for (let round = 0; ; round++) {
    const last = round >= rounds || forceAnswer
    compact(msgs, num_ctx)
    let roundText = ''
    let stats
    try {
      stats = await streamChat({
        model,
        messages: last ? [...msgs, { role: 'system', content: 'Stop using tools now and answer with what you have.' }] : msgs,
        num_ctx,
        signal,
        tools: last ? undefined : tools,
        onChunk: (c) => {
          roundText += c.content
          thinking += c.thinking
          onUpdate({ content: show(roundText), thinking })
        },
      })
    } catch (e) {
      if (round === 0 && /does not support tools/i.test(String(e.message))) throw new NoToolsError(e.message)
      throw e
    }
    const calls = stats.toolCalls || []
    // Nothing at all, or a tool call written out as text that Ollama couldn't read (Qwen's
    // "<function=…><parameter=…>…</tool_call>" leaking into the reply). Ask again, a few times per reply.
    const broken = !calls.length && BROKEN_CALL.test(roundText)
    if (!calls.length && (broken || !roundText.trim()) && retries > 0 && !last) {
      retries--
      if (broken) {
        thinking += (thinking ? '\n\n' : '') + roundText.replace(BROKEN_CALL_ALL, '').trim()
        onUpdate({ content: show(''), thinking })
      }
      msgs.push({
        role: 'system',
        content: broken
          ? 'Your last tool call was written as text and could not be read. Call the tool again with valid arguments (one tool call at a time), or answer in text.'
          : 'Your last reply was empty (a tool call could not be read). Call the tool again with simple, valid JSON arguments, or answer in text.',
      })
      continue
    }
    // Out of retries after doing work: one last round without tools, so the reply never ends blank.
    if (!calls.length && usedTools && !last && (broken || !roundText.trim())) {
      forceAnswer = true
      if (broken) onUpdate({ content: show(''), thinking })
      continue
    }
    if (!calls.length) return stats
    usedTools = true

    // Text written before a tool call: a short preamble ("Let me look that up") goes with the thinking; a real piece
    // of the answer (worked solutions before "I've also made a file") stays in the reply. Only before the first tool
    // call, or before making a file (solutions written after reading pages with a tool): other later text is the model
    // working (a coding agent thinking aloud between steps).
    const before = roundText.replace(BROKEN_CALL_ALL, '').trim()
    const makesFile = calls.some((c) => /^(create_|fill_)/.test(c.function?.name || ''))
    if (before.length > 300 && (makesFile || !msgs.some((m) => m.role === 'tool'))) {
      kept = show(before)
      onUpdate({ content: kept, thinking })
    } else if (before) {
      thinking += (thinking ? '\n\n' : '') + before
      onUpdate({ content: kept, thinking })
    }
    msgs.push({ role: 'assistant', content: roundText, tool_calls: calls })
    for (const call of calls) {
      const name = call.function?.name
      const set = owner.get(name)
      let r = set
        ? await abortable(set.run(name, call.function?.arguments || {}), signal)
        : `Unknown tool "${name}". The tools are: ${[...owner.keys()].join(', ')}.`
      if (typeof r === 'string') r = { content: r }
      if (r.final) forceAnswer = true
      msgs.push({ role: 'tool', tool_name: name || 'unknown', content: r.content, ...(r.images?.length ? { images: r.images } : {}) })
    }
  }
}
