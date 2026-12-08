import { useState } from 'react'
import { LockIcon, TrashIcon } from './Icons.jsx'

const TEXT = {
  unlock: { title: (n) => `Unlock “${n}”`, button: 'Unlock', fields: ['current'] },
  set: { title: (n) => `Add a password to “${n}”`, button: 'Add password', fields: ['next', 'confirm'] },
  change: { title: (n) => `Change the password of “${n}”`, button: 'Change password', fields: ['current', 'next', 'confirm'] },
  remove: { title: (n) => `Remove the password from “${n}”`, button: 'Remove password', fields: ['current'] },
  delete: { title: (n) => `Delete the folder “${n}”`, button: 'Delete folder', fields: ['current'] },
}
const LABEL = { current: 'Password', next: 'New password', confirm: 'Type it again' }

// mode: unlock | set | change | remove | delete. onSubmit({ current, next, withChats }) → an error message, or
// nothing when done. Deleting a folder without a password asks for none; it can take its chats with it (unticked
// by default).
export default function FolderPassword({ mode, folder, chatCount = 0, onSubmit, onClose }) {
  const base = TEXT[mode]
  const t = mode === 'delete' && !folder.password ? { ...base, fields: [] } : base
  const [withChats, setWithChats] = useState(false)
  const [vals, setVals] = useState({ current: '', next: '', confirm: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (t.fields.includes('current') && !vals.current) return setError('Type the password.')
    if (t.fields.includes('next')) {
      if (vals.next.length < 4) return setError('Use at least 4 characters.')
      if (vals.next !== vals.confirm) return setError('The two passwords are different.')
    }
    setBusy(true)
    setError('')
    try {
      const err = await onSubmit({ current: vals.current, next: vals.next, withChats: mode === 'delete' && withChats })
      if (err) setError(err)
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="web-intro folder-pass" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>
          {mode === 'delete' ? <TrashIcon /> : <LockIcon />} {t.title(folder.name)}
        </h2>
        {mode === 'set' && (
          <p className="dim small">
            The folder’s chats are hidden in Unix, here and on your phone, until the password is typed. It keeps them away
            from someone using Unix; the chat files themselves aren’t encrypted.
          </p>
        )}
        {mode === 'delete' && chatCount === 0 && <p className="dim small">The folder is empty.</p>}
        {mode === 'delete' && chatCount > 0 && (
          <>
            <p className="dim small">
              {withChats
                ? `The folder and its ${chatCount === 1 ? 'chat' : `${chatCount} chats`} will be deleted.`
                : `Its ${chatCount === 1 ? 'chat isn’t' : `${chatCount} chats aren’t`} deleted: ${chatCount === 1 ? 'it moves' : 'they move'} to Recents.`}
            </p>
            <label className="folder-pass-check">
              <input type="checkbox" checked={withChats} onChange={(e) => setWithChats(e.target.checked)} />
              <span>Also delete the {chatCount === 1 ? 'chat' : `${chatCount} chats`} in it</span>
            </label>
            {withChats && (
              <div className="folder-pass-warn" role="alert">
                <TrashIcon width={16} height={16} />
                <span>
                  This deletes {chatCount === 1 ? 'the chat' : chatCount === 2 ? 'both chats' : `all ${chatCount} chats`} in “{folder.name}” and the files
                  added to {chatCount === 1 ? 'it' : 'them'}. A copy of each goes to Backup chats, where you can bring it back
                  from Settings.
                </span>
              </div>
            )}
          </>
        )}
        {t.fields.map((f, i) => (
          <label key={f} className="folder-pass-field">
            <span>{LABEL[f]}</span>
            <input
              type="password"
              autoFocus={i === 0}
              autoComplete={f === 'current' ? 'current-password' : 'new-password'}
              value={vals[f]}
              onChange={(e) => setVals((v) => ({ ...v, [f]: e.target.value }))}
            />
          </label>
        ))}
        {error && <div className="bad small">{error}</div>}
        {t.fields.includes('current') && (
          <details className="dim small folder-forgot">
            <summary>Forgot it?</summary>
            Close Unix, open <code>folders.json</code> in your chats folder (Settings → Storage → Chats &amp; projects shows where), and delete the
            folder’s <code>"password"</code> entry. Then open Unix again; the folder is open with no password.
          </details>
        )}
        <div className="form-actions">
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={mode === 'delete' ? 'danger' : 'primary'} disabled={busy}>
            {busy ? 'Checking…' : mode === 'delete' && withChats ? 'Delete folder and chats' : t.button}
          </button>
        </div>
      </form>
    </div>
  )
}
