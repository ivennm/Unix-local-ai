// A working folder per project, or per chat outside a project (files-plan.md, steps 4–5; projectId is then the
// chat's id): the only code that touches it. Every path the AI gives
// is resolved inside the project's folder (".." and links pointing outside are refused), every change is backed up
// to <folder>\.unix\history first so it can be undone, and commands run in the folder with a time limit.
// The page asks the user before deleting or running anything; this file only does what it's told, safely.
const path = require('node:path')
const fs = require('node:fs/promises')
const fsSync = require('node:fs')
const crypto = require('node:crypto')
const { spawn, execFile } = require('node:child_process')

const MAX_READ_CHARS = 24000
const MAX_WRITE_BYTES = 5 * 1024 * 1024
const MAX_OUTPUT_CHARS = 8000
const SKIP_DIRS = new Set(['node_modules', '.git', '.unix', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', '.cache'])

const norm = (p) => path.resolve(p).toLowerCase()
const isInside = (root, p) => {
  const r = norm(root)
  const f = norm(p)
  return f === r || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep)
}

// Folders that would be dangerous to hand to the AI. protect: Unix's own folders (chats, files, models, app data).
function folderProblem(dir, protect = []) {
  if (!dir || !path.isAbsolute(dir)) return 'Choose a folder.'
  const full = path.resolve(dir)
  if (path.parse(full).root.toLowerCase() === full.toLowerCase()) return 'A whole drive can’t be a working folder. Choose or create a folder inside it.'
  const home = require('node:os').homedir()
  const env = process.env
  const banned = [env.SystemRoot || 'C:\\Windows', env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData, env.APPDATA, env.LOCALAPPDATA].filter(Boolean)
  if (banned.some((b) => isInside(b, full))) return 'System and program folders can’t be a working folder.'
  if (norm(full) === norm(home)) return 'Your whole user folder can’t be a working folder. Choose or create a folder inside it.'
  if (['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos', 'onedrive'].some((n) => norm(full) === norm(path.join(home, n))))
    return 'Choose or create a folder inside it, so the AI only sees the files it needs.'
  for (const p of protect.filter(Boolean)) if (isInside(p, full) || isInside(full, p)) return 'That folder holds Unix’s own files (chats, attachments or models). Choose another folder.'
  return null
}

function createWorkspaces({ getMap, setMap, protect = () => [] }) {
  const dirOf = (projectId) => {
    const d = getMap()[String(projectId)]
    return d && fsSync.existsSync(d) ? d : null
  }

  // A path the AI gave → a full path inside the folder, or an error. Links are followed and checked too.
  async function resolveIn(projectId, rel = '.') {
    const base = dirOf(projectId)
    if (!base) throw new Error('There is no working folder (or it was moved or deleted).')
    const clean = String(rel ?? '.').replace(/^["']|["']$/g, '').trim() || '.'
    const full = path.resolve(base, clean)
    if (!isInside(base, full)) throw new Error(`"${clean}" is outside the working folder. Use paths inside it, like "src/app.js".`)
    // The real location of the nearest existing part of the path must also be inside (no links out).
    let probe = full
    while (!fsSync.existsSync(probe) && probe !== path.dirname(probe)) probe = path.dirname(probe)
    const real = await fs.realpath(probe).catch(() => probe)
    const realBase = await fs.realpath(base).catch(() => base)
    if (!isInside(realBase, real)) throw new Error(`"${clean}" leads outside the working folder.`)
    return { base, full, rel: path.relative(base, full).split(path.sep).join('/') || '.' }
  }
  const noUnixDir = (r) => {
    if (r.rel === '.unix' || r.rel.startsWith('.unix/')) throw new Error('The .unix folder holds Unix’s undo history; leave it alone.')
  }

  // ---------- History (undo) ----------

  const histDir = (base) => path.join(base, '.unix', 'history')
  async function backup(base, full, rel, action) {
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`
    const dir = histDir(base)
    await fs.mkdir(dir, { recursive: true })
    let existed = false
    try {
      const st = await fs.stat(full)
      existed = true
      if (st.isDirectory()) await fs.cp(full, path.join(dir, id), { recursive: true })
      else await fs.copyFile(full, path.join(dir, id))
    } catch (e) {
      if (existed) throw e
    }
    const entry = { id, rel, action, existed, at: Date.now() }
    await fs.appendFile(path.join(dir, 'index.jsonl'), JSON.stringify(entry) + '\n')
    return entry
  }

  // A finished file (files.cjs saveOutput) is about to be made at full, inside the folder: note it as created, so
  // the reply's Undo removes it like any file the AI wrote.
  async function recordCreate(projectId, full) {
    const base = dirOf(projectId)
    if (!base || !isInside(base, full)) return null
    return backup(base, full, path.relative(base, full).split(path.sep).join('/'), 'created')
  }

  // Undo changes (newest first): a file that didn't exist is removed; one that did gets its old copy back.
  async function undo(projectId, ids) {
    const base = dirOf(projectId)
    if (!base) return { ok: false, error: 'The working folder is gone.' }
    const index = (await fs.readFile(path.join(histDir(base), 'index.jsonl'), 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
    const wanted = new Set(ids || [])
    const list = index.filter((e) => wanted.has(e.id)).sort((a, b) => b.at - a.at || (b.id > a.id ? 1 : -1))
    // Made in another folder (the folder was changed since): nothing here to put back.
    if (!list.length) return { ok: false, error: 'These changes were made in a different working folder. Switch back to it to undo them.' }
    const restored = []
    for (const e of list) {
      const { full } = await resolveIn(projectId, e.rel)
      const saved = path.join(histDir(base), e.id)
      await fs.rm(full, { recursive: true, force: true })
      if (e.existed) {
        await fs.mkdir(path.dirname(full), { recursive: true })
        await fs.cp(saved, full, { recursive: true })
      }
      restored.push(e.rel)
    }
    return { ok: true, restored }
  }

  // ---------- Files ----------

  async function list(projectId, rel = '.') {
    const r = await resolveIn(projectId, rel)
    const out = []
    let more = 0
    async function walk(dir, prefix, depth) {
      const items = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
      items.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))
      for (const it of items) {
        if (out.length >= 300) {
          more++
          continue
        }
        const p = prefix ? `${prefix}/${it.name}` : it.name
        if (it.isDirectory()) {
          if (SKIP_DIRS.has(it.name)) {
            out.push(`${p}/ (not listed)`)
            continue
          }
          out.push(`${p}/`)
          if (depth < 3) await walk(path.join(dir, it.name), p, depth + 1)
        } else {
          const st = await fs.stat(path.join(dir, it.name)).catch(() => null)
          out.push(`${p} (${st ? (st.size < 1024 ? `${st.size} B` : `${Math.round(st.size / 1024)} KB`) : '?'})`)
        }
      }
    }
    const st = await fs.stat(r.full).catch(() => null)
    if (!st) return { ok: false, error: `"${r.rel}" doesn't exist.` }
    if (!st.isDirectory()) return { ok: false, error: `"${r.rel}" is a file; use read_file.` }
    await walk(r.full, r.rel === '.' ? '' : r.rel, 0)
    return { ok: true, rel: r.rel, entries: out, more }
  }

  async function read(projectId, rel, { from, to } = {}) {
    const r = await resolveIn(projectId, rel)
    const st = await fs.stat(r.full).catch(() => null)
    if (!st) return { ok: false, error: `"${r.rel}" doesn't exist.` }
    if (st.isDirectory()) return { ok: false, error: `"${r.rel}" is a folder; use list_files.` }
    const buf = await fs.readFile(r.full)
    if (buf.subarray(0, 8000).includes(0)) return { ok: false, error: `"${r.rel}" is a binary file (${Math.round(st.size / 1024)} KB).` }
    const lines = buf.toString('utf8').split(/\r?\n/)
    const a = Math.max(1, Number(from) || 1)
    let b = Math.min(lines.length, Number(to) || lines.length)
    let text = ''
    for (let i = a; i <= b; i++) {
      const line = `${String(i).padStart(4)}| ${lines[i - 1]}\n`
      if (text.length + line.length > MAX_READ_CHARS) {
        b = i - 1
        break
      }
      text += line
    }
    return { ok: true, rel: r.rel, from: a, to: b, total: lines.length, text, path: r.full }
  }

  async function write(projectId, rel, content) {
    const r = await resolveIn(projectId, rel)
    noUnixDir(r)
    const data = Buffer.from(String(content ?? ''), 'utf8')
    if (data.length > MAX_WRITE_BYTES) return { ok: false, error: 'That file is too big to write.' }
    const st = await fs.stat(r.full).catch(() => null)
    if (st?.isDirectory()) return { ok: false, error: `"${r.rel}" is a folder.` }
    const change = await backup(r.base, r.full, r.rel, st ? 'changed' : 'created')
    await fs.mkdir(path.dirname(r.full), { recursive: true })
    await fs.writeFile(r.full, data)
    return { ok: true, rel: r.rel, path: r.full, change, size: data.length }
  }

  // Replace one exact piece of a file. It must appear exactly once, so the AI can't change the wrong place.
  async function edit(projectId, rel, oldText, newText) {
    const r = await resolveIn(projectId, rel)
    noUnixDir(r)
    const cur = await fs.readFile(r.full, 'utf8').catch(() => null)
    if (cur === null) return { ok: false, error: `"${r.rel}" doesn't exist; use write_file to create it.` }
    const crlf = cur.includes('\r\n')
    const body = crlf ? cur.replace(/\r\n/g, '\n') : cur
    const oldN = String(oldText ?? '').replace(/\r\n/g, '\n')
    if (!oldN) return { ok: false, error: 'old_text is empty.' }
    const count = body.split(oldN).length - 1
    if (count === 0) return { ok: false, error: `old_text was not found in "${r.rel}". Read the file again and copy the text exactly.` }
    if (count > 1) return { ok: false, error: `old_text appears ${count} times in "${r.rel}". Include more of the surrounding lines so it is unique.` }
    const change = await backup(r.base, r.full, r.rel, 'changed')
    let next = body.replace(oldN, () => String(newText ?? '').replace(/\r\n/g, '\n'))
    if (crlf) next = next.replace(/\n/g, '\r\n')
    await fs.writeFile(r.full, next, 'utf8')
    return { ok: true, rel: r.rel, path: r.full, change }
  }

  async function mkdir(projectId, rel) {
    const r = await resolveIn(projectId, rel)
    noUnixDir(r)
    const existed = fsSync.existsSync(r.full)
    await fs.mkdir(r.full, { recursive: true })
    return { ok: true, rel: r.rel, existed }
  }

  async function remove(projectId, rel) {
    const r = await resolveIn(projectId, rel)
    noUnixDir(r)
    if (r.rel === '.') return { ok: false, error: 'The working folder itself can’t be deleted.' }
    if (!fsSync.existsSync(r.full)) return { ok: false, error: `"${r.rel}" doesn't exist.` }
    const change = await backup(r.base, r.full, r.rel, 'deleted')
    await fs.rm(r.full, { recursive: true, force: true })
    return { ok: true, rel: r.rel, change }
  }

  // ---------- Commands ----------

  const running = new Map() // jobId → child
  const killTree = (child) => {
    if (!child?.pid) return
    if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {})
    else child.kill('SIGKILL')
  }

  // Runs in the working folder with the user's normal shell (cmd on Windows). Output is trimmed for the model.
  function run(projectId, command, { jobId = crypto.randomUUID(), timeoutSec = 120, onOutput } = {}) {
    const base = dirOf(projectId)
    if (!base) return Promise.resolve({ ok: false, error: 'There is no working folder.' })
    const cmd = String(command || '').trim()
    if (!cmd) return Promise.resolve({ ok: false, error: 'No command.' })
    return new Promise((resolve) => {
      const started = Date.now()
      const child = spawn(cmd, { cwd: base, shell: true, windowsHide: true, env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' } })
      running.set(jobId, child)
      let out = ''
      let timedOut = false
      let stopped = false
      const add = (d) => {
        const s = d.toString('utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
        out += s
        if (out.length > 200000) out = out.slice(-100000)
        onOutput?.(s)
      }
      child.stdout.on('data', add)
      child.stderr.on('data', add)
      const timer = setTimeout(() => {
        timedOut = true
        killTree(child)
      }, Math.min(Math.max(5, Number(timeoutSec) || 120), 600) * 1000)
      child.on('stop', () => (stopped = true))
      const done = (code) => {
        clearTimeout(timer)
        running.delete(jobId)
        const trimmed = out.length > MAX_OUTPUT_CHARS ? `…(${out.length - MAX_OUTPUT_CHARS} characters cut)…\n${out.slice(-MAX_OUTPUT_CHARS)}` : out
        resolve({ ok: true, code, timedOut, stopped, seconds: Math.round((Date.now() - started) / 1000), output: trimmed.trim() })
      }
      child.on('error', (e) => {
        add(String(e.message || e))
        done(-1)
      })
      child.on('close', (code) => done(code))
    })
  }
  function stop(jobId) {
    const c = running.get(jobId)
    if (c) {
      c.emit('stop')
      killTree(c)
    }
    return { ok: !!c }
  }
  function stopAll() {
    for (const c of running.values()) killTree(c)
  }

  // ---------- Setting the folder ----------

  async function setFolder(projectId, dir) {
    const problem = folderProblem(dir, protect())
    if (problem) return { ok: false, error: problem }
    await fs.mkdir(dir, { recursive: true })
    await setMap({ ...getMap(), [String(projectId)]: path.resolve(dir) })
    return { ok: true, dir: path.resolve(dir) }
  }
  async function clearFolder(projectId) {
    const m = { ...getMap() }
    delete m[String(projectId)]
    await setMap(m)
    return { ok: true }
  }
  const inAny = (p) => Object.values(getMap()).some((d) => d && isInside(d, p))

  return { dirOf, setFolder, clearFolder, inAny, list, read, write, edit, mkdir, remove, undo, recordCreate, run, stop, stopAll, folderProblem }
}

module.exports = { createWorkspaces, folderProblem }
