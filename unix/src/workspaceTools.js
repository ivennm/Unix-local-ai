// The working folder as tools for the model (files-plan.md, steps 4–5). The PC does the file work safely
// (electron/workspace.cjs); this decides what the model may do and asks the user first where the plan says so:
// deleting, and running commands (Coding only), unless the user chose "Always allow" for that command.
import { workspace } from './ollama.js'
import { abortable } from './agent.js'
import { fileKind } from './attachments.js'

const fn = (name, description, properties, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', required, properties } },
})
const P = { type: 'string', description: 'Path inside the working folder, e.g. "src/app.js" ("." for the folder itself).' }

const LIMITS = { writes: 60, commands: 12 }

export function createWorkspaceToolset({ projectId, dir, coding, signal, onStep, onChange, ask, allowed = [], onAllow }) {
  const tools = [
    fn('list_files', 'List the files and folders in the working folder (or a folder inside it), three levels deep.', { path: P }),
    fn('read_file', 'Read a text file from the working folder, with line numbers. Long files: give from/to lines.', {
      path: P,
      from: { type: 'integer', description: 'First line (optional).' },
      to: { type: 'integer', description: 'Last line (optional).' },
    }, ['path']),
    fn('write_file', 'Create a file in the working folder, or replace a whole file. Folders are made as needed.', {
      path: P,
      content: { type: 'string', description: 'The complete file content.' },
    }, ['path', 'content']),
    fn('edit_file', 'Change part of an existing file: old_text (copied exactly from read_file, without the line numbers) is replaced by new_text. old_text must appear once.', {
      path: P,
      old_text: { type: 'string' },
      new_text: { type: 'string' },
    }, ['path', 'old_text', 'new_text']),
    fn('make_folder', 'Create a folder in the working folder.', { path: P }, ['path']),
    fn('delete_file', 'Delete a file or folder in the working folder. The user is asked first; it can be undone.', { path: P }, ['path']),
    ...(coding
      ? [
          fn('run_command', 'Run a command in the working folder (Windows cmd), e.g. "npm install", "npm test", "python main.py". The user is asked first. Don’t start servers that keep running.', {
            command: { type: 'string' },
            timeout_seconds: { type: 'integer', description: 'Up to 600; default 120.' },
          }, ['command']),
        ]
      : []),
  ]
  let writes = 0
  let commands = 0
  const always = new Set(allowed)
  // What the user already said no to in this reply: the model isn't allowed to ask again.
  const declined = new Set()

  const change = (r, type, label) => {
    if (r.change) onChange({ id: r.change.id, rel: r.rel, path: r.path || null, action: r.change.action, kind: r.path ? fileKind(r.rel) : null })
    return label
  }

  async function run(name, a) {
    const call = (n, ...args) => abortable(workspace(n, projectId, ...args), signal)
    const path = String(a.path ?? '.')
    const typeOf = { list_files: 'list', read_file: 'open', write_file: 'write', edit_file: 'edit', make_folder: 'mkdir', delete_file: 'delete', run_command: 'run' }
    const step = onStep({ label: name === 'run_command' ? String(a.command || '') : path, state: 'running', type: typeOf[name] })
    const done = (msg, detail) => {
      onStep({ state: 'done', ...(detail ? { detail } : {}) }, step)
      return msg
    }
    const fail = (msg) => {
      onStep({ state: 'error', detail: msg }, step)
      return `Error: ${msg}`
    }
    // The user said no: the step says so plainly, the model gets told what to do instead.
    const refused = (forModel, final = false) => {
      onStep({ state: 'error', detail: 'you said no', declined: true }, step)
      // Asking again for what was refused: the tool work ends here and the model has to answer.
      return final ? { content: `Not done: ${forModel}`, final: true } : `Not done: ${forModel}`
    }
    try {
      if (name === 'list_files') {
        const r = await call('list', path)
        if (!r.ok) return fail(r.error)
        const body = r.entries.length ? r.entries.join('\n') : '(empty)'
        return done(`Working folder${r.rel === '.' ? '' : ` "${r.rel}"`}:\n${body}${r.more ? `\n(${r.more} more not listed)` : ''}`, `${r.entries.length} items`)
      }
      if (name === 'read_file') {
        const r = await call('read', path, { from: a.from, to: a.to })
        if (!r.ok) return fail(r.error)
        const more = r.to < r.total ? `\n[Lines ${r.to + 1}–${r.total} not shown; read them with from/to.]` : ''
        return done(`${r.rel}, lines ${r.from}–${r.to} of ${r.total}:\n${r.text}${more}`, `lines ${r.from}–${r.to}`)
      }
      if (name === 'write_file' || name === 'edit_file' || name === 'make_folder') {
        if (++writes > LIMITS.writes) return fail(`the limit of ${LIMITS.writes} file changes per reply is reached. Stop and tell the user what's left.`)
        if (name === 'make_folder') {
          const r = await call('mkdir', path)
          if (!r.ok) return fail(r.error)
          return done(`Folder "${r.rel}" ${r.existed ? 'already existed' : 'created'}.`)
        }
        const r = name === 'write_file' ? await call('write', path, a.content ?? '') : await call('edit', path, a.old_text, a.new_text)
        if (!r.ok) return fail(r.error)
        const what = r.change?.action === 'created' ? 'Created' : 'Saved'
        return done(change(r, name, `${what} "${r.rel}".`), r.change?.action === 'created' ? 'new file' : undefined)
      }
      if (name === 'delete_file') {
        const key = `delete:${path}`
        if (declined.has(key)) return refused('the user pressed “Keep it” on the confirmation card for this file a moment ago (that is their answer, not an error). Leave it and tell them it was kept.', true)
        const answer = await ask({ type: 'delete', path })
        if (answer === 'no') {
          declined.add(key)
          return refused('the user pressed “Keep it” on the confirmation card, so the file was not deleted. That is their choice, not an error; tell them it was kept.')
        }
        const r = await call('delete', path)
        if (!r.ok) return fail(r.error)
        return done(change(r, name, `Deleted "${r.rel}". (The user can undo it.)`))
      }
      if (name === 'run_command') {
        if (!coding) return fail('commands can only be run in Coding.')
        if (++commands > LIMITS.commands) return fail(`the limit of ${LIMITS.commands} commands per reply is reached.`)
        const command = String(a.command || '').trim()
        if (!always.has(command)) {
          if (declined.has(`run:${command}`)) return refused('the user pressed “Don’t run” on the confirmation card for this command a moment ago (that is their answer, not an error). Answer them now without it.', true)
          const answer = await ask({ type: 'run', command })
          if (answer === 'no') {
            declined.add(`run:${command}`)
            return refused('the user pressed “Don’t run” on the confirmation card. That is their choice, not an error; don’t try it again, carry on without it or ask them.')
          }
          if (answer === 'always') {
            always.add(command)
            onAllow?.(command)
          }
        }
        const jobId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
        const stopIt = () => workspace('stop', jobId)
        signal?.addEventListener('abort', stopIt, { once: true })
        const r = await call('run', command, { jobId, timeoutSec: a.timeout_seconds })
        signal?.removeEventListener('abort', stopIt)
        if (!r.ok) return fail(r.error)
        const status = r.timedOut ? `stopped after ${r.seconds} s (time limit)` : r.stopped ? 'stopped' : `exit code ${r.code}`
        onStep({ state: r.code === 0 ? 'done' : 'error', detail: `${status}, ${r.seconds} s`, output: r.output.slice(-1500) }, step)
        return `$ ${command}\n(${status}, ${r.seconds} s)\n${r.output || '(no output)'}`
      }
      return fail(`unknown tool ${name}`)
    } catch (e) {
      if (e?.name === 'AbortError') {
        onStep({ state: 'error', detail: 'stopped' }, step)
        throw e
      }
      return fail(String(e.message || e))
    }
  }

  return { tools, run }
}

export function workspaceInstructions({ dir, coding, inProject = true }) {
  return (
    `This ${inProject ? 'project' : 'chat'} has a working folder on the user's PC: ${dir}. You can list, read, create and change files in it with ` +
    'the file tools (paths are relative to it). Work only there. Read a file before changing it, prefer edit_file for small ' +
    'changes, and keep files complete and working. ' +
    (coding
      ? 'You are a coding agent here: when asked to build or fix something, look at what is in the folder, plan briefly, ' +
        'write the files, then run it or its tests with run_command (the user approves each command) and fix errors, a few rounds at most. ' +
        'For a web page or app, make index.html open directly in a browser when possible. Finish with what you made, how to run it, and what is left. '
      : '') +
    'Finished documents you make with create_document and the other file tools are saved into this folder too.'
  )
}
