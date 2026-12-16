// One line for the graphics card. Every window and device (the PC, phones, a Mac, several tabs) asks here before it
// loads a model or makes a reply, and one at a time gets its turn, in the order they asked. The models Unix uses fill
// most of the card, so a second one would only slow both down or fail.
//
// A ticket: waiting → granted (its page has a moment to answer) → running → gone. Pages send a sign of life every few
// seconds (beat). A phone that was locked or lost its connection can't answer its turn, so it's skipped, and keeps its
// place in line for when it's back. One that vanishes while running gives the card back after RUNNING_LOST_MS.
const GRANT_MS = 15000
const RUNNING_LOST_MS = 90000 // hidden tabs may only wake once a minute
const AWAY_MS = 90000
const FORGET_MS = 10 * 60 * 1000
const SWEEP_MS = 5000

function createGpuQueue({ onChange = () => {}, now = Date.now } = {}) {
  let tickets = [] // in order; the one granted or running, if any, can be anywhere (someone ahead may be away)
  let seq = 0
  const epoch = now().toString(36) + Math.random().toString(36).slice(2, 6) // tells pages Unix was restarted
  let timer = null

  const active = () => tickets.find((t) => t.state !== 'waiting')
  // place: 0 = has the card; 1, 2, … = its number in the line; null = away (skipped for now).
  const snapshot = () => {
    let n = 0
    return {
      ok: true,
      epoch,
      seq,
      tickets: [...tickets]
        .sort((a, b) => (a.state === 'waiting') - (b.state === 'waiting'))
        .map((t) => ({
          id: t.id, client: t.client, chatId: t.chatId, kind: t.kind, device: t.device, state: t.state,
          place: t.state !== 'waiting' ? 0 : t.away ? null : ++n,
        })),
    }
  }
  const changed = () => {
    seq++
    onChange(snapshot())
  }

  function pump() {
    if (active()) return
    const next = tickets.find((t) => !t.away)
    if (next) Object.assign(next, { state: 'granted', grantedAt: now() })
  }

  function sweep() {
    const t0 = now()
    const before = JSON.stringify(snapshot().tickets)
    for (const t of tickets) {
      if (t.state === 'granted' && t0 - t.grantedAt > GRANT_MS) Object.assign(t, { state: 'waiting', away: true })
      else if (t.state === 'waiting' && t0 - t.beat > AWAY_MS) t.away = true
    }
    tickets = tickets.filter((t) => t0 - t.beat <= (t.state === 'running' ? RUNNING_LOST_MS : FORGET_MS))
    pump()
    if (JSON.stringify(snapshot().tickets) !== before) changed()
    schedule()
  }
  function schedule() {
    clearInterval(timer)
    timer = null
    if (!tickets.length) return
    timer = setInterval(sweep, SWEEP_MS)
    timer.unref?.()
  }

  // local: asked by the PC's own window (over IPC), not through the gateway.
  // ifFree: only take the card if nobody has it or is waiting for it.
  function join({ id, client, chatId = null, kind = 'chat', device = 'the PC', local = false, ifFree = false } = {}) {
    if (!id || !client) return { ok: false, error: 'Bad ticket.' }
    const mine = tickets.find((t) => t.id === String(id))
    if (mine) return beat({ client })
    if (ifFree && tickets.some((t) => !t.away)) return snapshot()
    tickets.push({ id: String(id), client: String(client), chatId, kind, device, local, state: 'waiting', away: false, beat: now() })
    pump()
    changed()
    schedule()
    return snapshot()
  }

  // "It's my turn and I'm here." started: false if the turn was already given to someone else.
  function start({ id } = {}) {
    const t = tickets.find((x) => x.id === String(id))
    if (t) t.beat = now()
    const started = !!t && t.state !== 'waiting'
    if (started && t.state === 'granted') {
      t.state = 'running'
      changed()
    }
    return { ...snapshot(), started }
  }

  function drop(test) {
    const n = tickets.length
    tickets = tickets.filter((t) => !test(t))
    if (tickets.length !== n) {
      pump()
      changed()
      schedule()
    }
    return snapshot()
  }

  function beat({ client } = {}) {
    let back = false
    for (const t of tickets) {
      if (t.client !== String(client)) continue
      t.beat = now()
      if (t.away) {
        t.away = false
        back = true
      }
    }
    if (back) {
      pump()
      changed()
    }
    return snapshot()
  }

  return {
    join,
    start,
    beat,
    leave: ({ id } = {}) => drop((t) => t.id === String(id)),
    bye: ({ client } = {}) => drop((t) => t.client === String(client)), // the page was closed
    dropLocal: () => drop((t) => t.local), // the PC's window was reloaded
    snapshot,
    sweep,
  }
}

module.exports = { createGpuQueue, GRANT_MS, RUNNING_LOST_MS, AWAY_MS, FORGET_MS }
