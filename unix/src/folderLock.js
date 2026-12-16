// Folder passwords. They hide a folder's chats in the app (on the PC and on the phone) until the password is typed;
// the chat files are kept apart in "Locked chats" inside the chats folder (electron/chatFiles.cjs) but not encrypted
// (the user chose this, so a forgotten password can be reset). Only a salted PBKDF2 hash of the password is stored, in folders.json.
const ITERATIONS = 210000
const enc = new TextEncoder()
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

function subtle() {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('Passwords need a secure page (the Unix app, or Mobile mode through its https address).')
  return s
}

async function derive(password, salt, iterations) {
  const s = subtle()
  const key = await s.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits'])
  return s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
}

// → { salt, hash, iterations }, saved with the folder.
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return { salt: toB64(salt), hash: toB64(await derive(password, salt, ITERATIONS)), iterations: ITERATIONS }
}

export async function checkPassword(password, rec) {
  if (!rec?.salt || !rec?.hash) return false
  const got = toB64(await derive(password, fromB64(rec.salt), rec.iterations || ITERATIONS))
  // Same length, compared in full (no early exit).
  let diff = got.length ^ rec.hash.length
  for (let i = 0; i < Math.max(got.length, rec.hash.length); i++) diff |= (got.charCodeAt(i) || 0) ^ (rec.hash.charCodeAt(i) || 0)
  return diff === 0
}
