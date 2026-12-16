// This page's side of the line for the graphics card (electron/gpuQueue.cjs). Every window and device waits in the
// same line; acquire() resolves when it's this reply's turn and gives back the function that ends the turn.
import { useEffect, useState } from 'react'
import { queueCall, onQueueUpdate, hasQueue } from './ollama.js'
import { CLIENT } from './storage.js'

const BEAT_MS = 5000

let state = { epoch: null, seq: -1, tickets: [] }
const watchers = new Set()
const mine = new Map() // ticket id → its join request, for as long as this page wants it
let beating = null

function take(s) {
  if (!s || !Array.isArray(s.tickets)) return
  if (s.epoch === state.epoch && s.seq < state.seq) return // an answer that was overtaken by a newer one
  state = s
  for (const w of [...watchers]) w(state)
}
const ask = async (name, req) => {
  const r = await queueCall(name, req)
  take(r)
  return r
}

if (hasQueue) {
  onQueueUpdate(take)
  queueCall('snapshot').then(take, () => {})
  // The page is closed (not just put in the background): its places in the line go right away.
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted && mine.size) queueCall('bye', { client: CLIENT }, { closing: true })
  })
  // Back from the background: say so at once, it may be this page's turn.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && mine.size && beat())
}

// Signs of life, and a second look in case an update got lost. A ticket the PC no longer knows (Unix was restarted,
// or this device was gone too long) goes to the end of the line.
async function beat() {
  const asked = [...mine.keys()]
  const r = await ask('beat', { client: CLIENT }).catch(() => null)
  if (!r?.tickets) return
  for (const id of asked) if (mine.has(id) && !mine.get(id).running && !r.tickets.some((t) => t.id === id)) ask('join', mine.get(id)).catch(() => {})
}
function keepBeating() {
  if (mine.size && !beating) beating = setInterval(beat, BEAT_MS)
  if (!mine.size && beating) {
    clearInterval(beating)
    beating = null
  }
}

export const queueState = () => state

export function useGpuQueue() {
  const [s, set] = useState(state)
  useEffect(() => {
    set(state)
    watchers.add(set)
    return () => watchers.delete(set)
  }, [])
  return s
}

const aborted = () => new DOMException('Stopped.', 'AbortError')

/**
 * Wait for the graphics card. kind: 'chat' | 'image' | 'video' | 'load'. onWait(ticketId): called once if others go
 * first. ifFree: don't wait; resolves to null when someone else has it.
 */
export async function acquire({ chatId = null, kind = 'chat', signal, onWait, ifFree = false }) {
  if (signal?.aborted) throw aborted()
  if (!hasQueue) return acquireLocal({ chatId, kind, signal, onWait, ifFree })
  const id = `${CLIENT}-${Math.random().toString(36).slice(2, 10)}`
  const req = { id, client: CLIENT, chatId, kind, ifFree }
  mine.set(id, req)
  keepBeating()
  const leave = () => {
    mine.delete(id)
    keepBeating()
    return ask('leave', { id }).catch(() => {})
  }
  try {
    const first = await ask('join', req)
    if (!first?.tickets) throw new Error(first?.error || 'Can’t reach the PC.')
    if (ifFree && !first.tickets.some((t) => t.id === id)) {
      mine.delete(id)
      keepBeating()
      return null
    }
    await new Promise((resolve, reject) => {
      let starting = false
      let told = false
      const done = (fn, v) => {
        watchers.delete(look)
        signal?.removeEventListener('abort', stop)
        fn(v)
      }
      const stop = () => done(reject, aborted())
      const look = (s) => {
        const t = s.tickets.find((x) => x.id === id)
        if (!t) return
        if (t.state === 'waiting') {
          if (!told) onWait?.(id)
          told = true
          return
        }
        if (starting) return
        starting = true
        ask('start', { id }).then(
          (r) => {
            starting = false
            if (!r?.started) return
            req.running = true
            done(resolve)
          },
          () => (starting = false) // the next beat tries again
        )
      }
      if (signal?.aborted) return stop()
      signal?.addEventListener('abort', stop, { once: true })
      watchers.add(look)
      look(state)
    })
    // Stopped while the PC was answering.
    if (signal?.aborted) throw aborted()
  } catch (e) {
    leave()
    throw e
  }
  let over = false
  return () => {
    if (over) return
    over = true
    leave()
  }
}

// The browser-only copy (npm run dev) has no PC to ask: a line for this page alone.
const line = []
const show = () => take({ epoch: 'local', seq: state.seq + 1, tickets: line.map((t, i) => ({ ...t.info, state: i ? 'waiting' : 'running', place: i })) })
function acquireLocal({ chatId, kind, signal, onWait, ifFree }) {
  if (ifFree && line.length) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const t = { info: { id: Math.random().toString(36).slice(2), client: CLIENT, chatId, kind, device: 'this device' } }
    const go = () => line[0]?.start?.()
    const leave = () => {
      const i = line.indexOf(t)
      if (i < 0) return
      line.splice(i, 1)
      show()
      go()
    }
    const stop = () => {
      leave()
      reject(aborted())
    }
    t.start = () => {
      t.start = null
      signal?.removeEventListener('abort', stop)
      resolve(leave)
    }
    signal?.addEventListener('abort', stop, { once: true })
    line.push(t)
    show()
    if (line.length > 1) onWait?.(t.info.id)
    go()
  })
}

// "another chat here, iPhone": who goes before this ticket (tickets come in order, the running one first).
export function aheadOf(s, ticket) {
  const before = s.tickets.filter((t) => t.place !== null && t.id !== ticket.id && t.place < (ticket.place ?? Infinity))
  return [...new Set(before.map((t) => (t.client !== CLIENT ? t.device : t.kind === 'load' ? 'a model that is loading' : 'another chat here')))].join(', ')
}

export function placeText(s, ticket) {
  if (!ticket) return 'Getting in line…'
  if (ticket.place === 0) return 'Starting…'
  if (ticket.place === null) return 'In queue. Reconnecting to the PC…'
  const after = aheadOf(s, ticket)
  return `Number ${ticket.place} in the queue${ticket.place === 1 ? ', next up' : ''}${after ? `. Waiting for ${after}` : ''}.`
}
