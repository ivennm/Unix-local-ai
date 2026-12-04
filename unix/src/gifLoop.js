// Theme GIFs that should keep playing (sidebar, reactions): many GIFs are saved to play once or a few times.
// Whether a GIF repeats is set inside the file (the NETSCAPE2.0 block's loop count; no block = play once), so
// load the bytes, set it to 0 (forever) and show a copy. The file on disk isn't changed.
import { useEffect, useState } from 'react'

const cache = new Map() // src → Promise<blob URL, or src if the file couldn't be changed>
const LOOP = [...'NETSCAPE2.0'].map((c) => c.charCodeAt(0))

function indexOf(bytes, seq) {
  outer: for (let i = 0; i <= bytes.length - seq.length; i++) {
    for (let j = 0; j < seq.length; j++) if (bytes[i + j] !== seq[j]) continue outer
    return i
  }
  return -1
}

// Exported for tests. Returns new bytes that loop forever, or null if this isn't a GIF.
export function loopForever(bytes) {
  if (bytes.length < 13 || bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return null // "GIF"
  const at = indexOf(bytes, LOOP)
  if (at >= 0) {
    // 0x21 0xFF 0x0B "NETSCAPE2.0" then the sub-block 0x03 0x01 <count lo> <count hi> 0x00
    if (bytes[at + 11] !== 0x03 || bytes[at + 12] !== 0x01) return null
    const out = bytes.slice()
    out[at + 13] = 0
    out[at + 14] = 0
    return out
  }
  // No loop block: add one right after the header, screen descriptor and global color table.
  const packed = bytes[10]
  const end = 13 + (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0)
  if (end > bytes.length) return null
  const block = [0x21, 0xff, 0x0b, ...LOOP, 0x03, 0x01, 0x00, 0x00, 0x00]
  const out = new Uint8Array(bytes.length + block.length)
  out.set(bytes.subarray(0, end))
  out.set(block, end)
  out.set(bytes.subarray(end), end + block.length)
  out.set([0x38, 0x39], 3) // "GIF87a" → "GIF89a", which allows extension blocks
  return out
}

function looping(src) {
  if (!cache.has(src)) {
    cache.set(
      src,
      fetch(src)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
        .then((buf) => {
          const out = loopForever(new Uint8Array(buf))
          return out ? URL.createObjectURL(new Blob([out], { type: 'image/gif' })) : src
        })
        .catch(() => {
          cache.delete(src) // try again next time (say, the PC was briefly unreachable)
          return src
        })
    )
  }
  return cache.get(src)
}

// The src to put on an <img> for a GIF that should repeat. null until it's ready, so the GIF doesn't
// start once, stop, and start again.
export function useLoopingGif(src) {
  const [shown, setShown] = useState(null)
  useEffect(() => {
    let live = true
    setShown(null)
    if (src) looping(src).then((u) => live && setShown(u))
    return () => {
      live = false
    }
  }, [src])
  return shown
}
