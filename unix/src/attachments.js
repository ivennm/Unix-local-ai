// Attachments → what the model can take in: text and images (files-plan.md, step 1).
// Files are stored on the PC (electron/files.cjs) and read back through mediaUrl(), so this works the same in the
// PC window and on a phone in Mobile mode. What fits goes in with the message; the rest the model reads with tools
// (read_file_pages, view_file_page, find_in_file), so a 40-page PDF works with an 8K–16K model too.
import { mediaUrl, transcribe } from './ollama.js'
import { readDocx, readXlsx, readPptx } from './readOffice.js'
import { resample, normalize, toWav } from './speech.js'

// ---------- Kinds ----------

const IMAGE = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']
const TEXT = [
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx',
  'py', 'ipynb', 'java', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'lua', 'r', 'm',
  'sh', 'bat', 'ps1', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'sql', 'log', 'tex', 'srt', 'vtt', 'rtf',
]
const OFFICE = { docx: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', pptx: 'pptx' }
const AUDIO = ['mp3', 'wav', 'm4a', 'ogg', 'oga', 'flac', 'aac', 'opus', 'weba']
// Not readable: said by name instead of sent as gibberish.
const LATER = {
  doc: 'old Word files (.doc); save it as .docx in Word first', xls: 'old Excel files (.xls); save it as .xlsx first',
  ppt: 'old PowerPoint files (.ppt); save it as .pptx first', mp4: 'video', mov: 'video', webm: 'video', mkv: 'video',
  avi: 'video', zip: 'zip files', '7z': 'archives', rar: 'archives', heic: 'HEIC photos (save it as JPG first)',
}

export const extOf = (name) => (String(name).match(/\.([^.\\/]+)$/)?.[1] || '').toLowerCase()
export function fileKind(name) {
  const e = extOf(name)
  if (IMAGE.includes(e)) return 'image'
  if (e === 'pdf') return 'pdf'
  if (TEXT.includes(e)) return 'text'
  if (OFFICE[e]) return OFFICE[e]
  if (AUDIO.includes(e)) return 'audio'
  return 'unsupported'
}
// Why a file can't be attached, or null.
export function unsupportedReason(name) {
  const e = extOf(name)
  if (fileKind(name) !== 'unsupported') return null
  return LATER[e] ? `Unix can't read ${LATER[e]} yet.` : `Unix can't read .${e || '?'} files.`
}
export const MAX_FILES_PER_MESSAGE = 20

// ---------- Reading ----------

const cache = new Map() // path → Promise<{ kind, pages: string[], scanned: boolean[] }>

async function bytesOf(path) {
  const r = await fetch(mediaUrl(path))
  if (!r.ok) throw new Error(`The file is missing (${r.status}).`)
  return new Uint8Array(await r.arrayBuffer())
}

// pdf.js runs on the page's own thread (globalThis.pdfjsWorker), so no separate worker file has to load from
// file:// in the packaged app. Loaded the first time a PDF is read.
let pdfjs
async function pdfLib() {
  if (!pdfjs) {
    const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs')])
    globalThis.pdfjsWorker = worker
    pdfjs = lib
  }
  return pdfjs
}
const pdfDocs = new Map() // path → Promise<PDFDocumentProxy>
export async function pdfDoc(path) {
  if (!pdfDocs.has(path)) {
    pdfDocs.set(
      path,
      (async () => (await pdfLib()).getDocument({ data: await bytesOf(path), isEvalSupported: false }).promise)()
    )
  }
  return pdfDocs.get(path).catch((e) => {
    pdfDocs.delete(path)
    throw e
  })
}

// A page with almost no text is a scan (or a full-page picture): the model needs to see it.
const SCANNED_BELOW = 80
// Math set in a font pdf.js can't map (matrices, vectors, equations) comes out as private-use symbols: the words
// are there but the numbers aren't. Such a page also goes to the model as a picture, so it reads them off the page.
const UNREADABLE = /[-�]/g
const garbled = (t) => {
  const n = (t.match(UNREADABLE) || []).length
  return n >= 5 && n / Math.max(1, t.replace(/\s/g, '').length) >= 0.03
}
const MISSING_NOTE =
  "(Some symbols on this page, usually math, could not be read from its text. Don't guess them: look at the page, or ask the user.)"
const TEXT_PAGE_CHARS = 3000 // a "page" of a text file, for the page tools

async function readPdf(path) {
  const doc = await pdfDoc(path)
  const pages = []
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent()
    pages.push(tc.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+\n/g, '\n').trim())
  }
  // Fillable forms: the field names, so the model can fill them in (fill_pdf_form in makeFiles.js). Read with
  // pdf-lib, the library that fills them (pdf.js misses fields in some forms).
  const fields = []
  try {
    if ((await doc.getMetadata()).info?.IsAcroFormPresent) {
      const raw = await doc.getData()
      const L = await import('pdf-lib')
      const pdf = await L.PDFDocument.load(raw, { ignoreEncryption: true, updateMetadata: false })
      const pageOf = new Map(pdf.getPages().map((p, i) => [p.ref.toString(), i + 1]))
      for (const f of pdf.getForm().getFields()) {
        const type =
          f instanceof L.PDFTextField ? 'text' : f instanceof L.PDFCheckBox ? 'checkbox' :
          f instanceof L.PDFRadioGroup || f instanceof L.PDFDropdown || f instanceof L.PDFOptionList ? 'choice' : null
        if (!type) continue
        const w = f.acroField.getWidgets()[0]
        const page = (w && pageOf.get(w.P()?.toString())) || 1
        const sel = type === 'choice' ? f.getSelected() : null
        const value = type === 'text' ? f.getText() || '' : type === 'checkbox' ? (f.isChecked() ? 'checked' : '') : (Array.isArray(sel) ? sel[0] : sel) || ''
        fields.push({ name: f.getName(), type, page, value, options: type === 'choice' ? f.getOptions().slice(0, 12) : [] })
      }
    }
  } catch {}
  return {
    kind: 'pdf',
    pages: pages.map((t) => t.replace(UNREADABLE, ' ')),
    scanned: pages.map((t) => t.replace(/\s/g, '').length < SCANNED_BELOW),
    garbled: pages.map(garbled),
    fields,
  }
}

async function readText(path) {
  const text = new TextDecoder().decode(await bytesOf(path))
  const pages = []
  for (let i = 0; i < text.length; i += TEXT_PAGE_CHARS) pages.push(text.slice(i, i + TEXT_PAGE_CHARS))
  return { kind: 'text', pages: pages.length ? pages : [''], scanned: [] }
}

async function readOffice(path, kind) {
  const bytes = await bytesOf(path)
  const r = kind === 'docx' ? await readDocx(bytes) : kind === 'xlsx' ? await readXlsx(bytes) : await readPptx(bytes)
  return { kind, pages: r.pages, scanned: [], html: r.html }
}

// Audio → a transcript, with the speech-to-text model on the PC (Parakeet), 28 s at a time with a little overlap.
const CLIP = 28
async function readAudio(path, onProgress) {
  const ctx = new OfflineAudioContext(1, 1, 16000)
  const buf = await ctx.decodeAudioData((await bytesOf(path)).buffer)
  const mono = new Float32Array(buf.length)
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch)
    for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels
  }
  const samples = resample(mono, buf.sampleRate, 16000)
  const step = CLIP * 16000
  const parts = []
  const total = Math.max(1, Math.ceil(samples.length / step))
  for (let k = 0; k < total; k++) {
    onProgress?.(k, total)
    const clip = samples.subarray(k * step, Math.min(samples.length, (k + 1) * step + 8000))
    const r = await transcribe(toWav(normalize(clip), 16000))
    if (r?.ok === false) throw new Error(r.error)
    const mins = Math.floor((k * CLIP) / 60)
    const secs = String((k * CLIP) % 60).padStart(2, '0')
    if (r?.text) parts.push(`[${mins}:${secs}] ${r.text}`)
  }
  const text = parts.join('\n') || '(No speech was heard.)'
  const pages = []
  for (let i = 0; i < text.length; i += TEXT_PAGE_CHARS) pages.push(text.slice(i, i + TEXT_PAGE_CHARS))
  return { kind: 'audio', pages, scanned: [], seconds: Math.round(buf.duration) }
}

// { kind, pages: string[], scanned: boolean[], fields?, html? }. Images have no pages.
// onProgress(done, total): audio only (it takes a while).
export function readFile(f, onProgress) {
  if (!cache.has(f.path)) {
    const p =
      f.kind === 'pdf'
        ? readPdf(f.path)
        : f.kind === 'text'
          ? readText(f.path)
          : OFFICE_KINDS.includes(f.kind)
            ? readOffice(f.path, f.kind)
            : f.kind === 'audio'
              ? readAudio(f.path, onProgress)
              : Promise.resolve({ kind: f.kind, pages: [], scanned: [] })
    cache.set(f.path, p)
    p.catch(() => cache.delete(f.path))
  }
  return cache.get(f.path)
}

// Images for the model: JPEG, longest side at most maxSide px, base64 without the data: prefix.
const IMAGE_SIDE = 1024
async function toJpeg(source, w, h, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff' // transparent PNGs: white paper, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await source(ctx, scale, canvas)
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}
const imageCache = new Map()
export function imageForModel(path, maxSide = IMAGE_SIDE) {
  const key = `${path}|${maxSide}`
  if (!imageCache.has(key)) {
    const p = (async () => {
      const bmp = await createImageBitmap(new Blob([await bytesOf(path)]))
      return toJpeg((ctx, _s, c) => ctx.drawImage(bmp, 0, 0, c.width, c.height), bmp.width, bmp.height, maxSide)
    })()
    imageCache.set(key, p)
    p.catch(() => imageCache.delete(key))
  }
  return imageCache.get(key)
}
// One PDF page as an image, for scans, formulas and diagrams.
export function pdfPageImage(path, n, maxSide = 1280) {
  const key = `${path}#${n}|${maxSide}`
  if (!imageCache.has(key)) {
    const p = (async () => {
      const page = await (await pdfDoc(path)).getPage(n)
      const vp = page.getViewport({ scale: 1 })
      return toJpeg(
        async (ctx, scale) => page.render({ canvasContext: ctx, viewport: page.getViewport({ scale }) }).promise,
        vp.width,
        vp.height,
        maxSide
      )
    })()
    imageCache.set(key, p)
    p.catch(() => imageCache.delete(key))
  }
  return imageCache.get(key)
}

// ---------- Fitting attachments into the request ----------

const tokens = (s) => Math.ceil(String(s).length / 3.5)
const IMAGE_TOKENS = 1100 // a 1024 px image, roughly, across Gemma and Qwen
const OFFICE_KINDS = ['docx', 'xlsx', 'pptx']
export const kindLabel = { pdf: 'PDF', image: 'image', text: 'text file', docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint', audio: 'audio, transcribed' }
const unit = { pdf: 'page', pptx: 'slide' }
const range = (a, b) => (a === b ? `page ${a}` : `pages ${a}–${b}`)

/**
 * messages: the API messages, user ones may carry files: [{ name, path, kind, size }].
 * Returns { messages, files, partial } where messages have the file text in their content and images in .images,
 * files is the numbered list of every attachment in the chat (for the tools), and partial is true when something
 * didn't fit (so the model needs the page tools to see it).
 */
export async function withAttachments(messages, { num_ctx, tools, onStep, vision = true }) {
  const out = messages.map((m) => ({ ...m }))
  const files = []
  for (const m of out) for (const f of m.files || []) files.push({ ...f, n: files.length + 1 })
  if (!files.length) return { messages: out.map(({ files: _f, ...m }) => m), files, partial: false }

  // Half the context for attachments; the conversation, the instructions and the answer share the rest.
  let budget = Math.floor(num_ctx * 0.5)
  // A model that can't see gets no images: they'd be dropped, and the page notes say what's missing instead.
  let imagesLeft = !vision ? 0 : num_ctx >= 16384 ? 6 : 3
  let partial = false
  const byPath = new Map(files.map((f) => [f.path, f]))

  // Newest message first: the files just attached matter most.
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i]
    if (!m.files?.length) continue
    const parts = []
    const images = []
    for (const meta of m.files) {
      const f = byPath.get(meta.path)
      const tag = `File ${f.n}: "${f.name}"`
      try {
        if (f.kind === 'image') {
          if (imagesLeft > 0 && budget >= IMAGE_TOKENS) {
            images.push(await imageForModel(f.path))
            imagesLeft--
            budget -= IMAGE_TOKENS
            parts.push(`[${tag} (image) is attached below.]`)
          } else {
            partial = true
            parts.push(`[${tag} (image) is not shown here${tools ? '; look at it with view_file_page' : ''}.]`)
          }
          continue
        }
        let step
        const doc = await readFile(f, (done, all) => {
          const label = `${f.name} (${Math.round((done / all) * 100)}%)`
          if (step === undefined) step = onStep?.({ label, state: 'running', type: 'listen' })
          else onStep?.({ label }, step)
        })
        if (step !== undefined) onStep?.({ label: f.name, state: 'done', detail: `${Math.max(1, Math.round(doc.seconds / 60))} min` }, step)
        f.fields = doc.fields
        const total = doc.pages.length
        const u = unit[f.kind]
        const head =
          `${tag} (${kindLabel[f.kind]}${u ? `, ${total} ${u}${total === 1 ? '' : 's'}` : total > 1 ? `, ${total} parts` : ''})` +
          (doc.fields?.length
            ? `\nThis PDF is a fillable form. Its fields: ${doc.fields
                .slice(0, 80)
                .map((x) => `"${x.name}" (${x.type}${x.options?.length ? `: ${x.options.join(' / ')}` : ''}, page ${x.page}${x.value && x.value !== 'Off' ? `, now "${x.value}"` : ''})`)
                .join('; ')}`
            : '')
        const shown = []
        let used = 0
        for (let p = 0; p < total; p++) {
          if (doc.scanned[p]) {
            // A scanned page: as an image if there's room, else the model can ask for it.
            if (imagesLeft > 0 && budget - used >= IMAGE_TOKENS) {
              images.push(await pdfPageImage(f.path, p + 1))
              imagesLeft--
              used += IMAGE_TOKENS
              shown.push(`--- Page ${p + 1} (a scan, attached as an image) ---`)
              continue
            }
            break
          }
          const t = tokens(doc.pages[p]) + 10
          if (used + t > budget) break
          used += t
          if (doc.garbled?.[p]) {
            // Text with its math missing: the words, plus the page as a picture for the numbers.
            if (imagesLeft > 0 && budget - used >= IMAGE_TOKENS) {
              images.push(await pdfPageImage(f.path, p + 1))
              imagesLeft--
              used += IMAGE_TOKENS
              shown.push(`--- Page ${p + 1} (its math didn't come through as text: read the numbers from the attached image of this page) ---\n${doc.pages[p]}`)
            } else {
              shown.push(`--- Page ${p + 1} ---\n${MISSING_NOTE}\n${doc.pages[p]}`)
            }
            continue
          }
          shown.push(f.kind === 'pdf' ? `--- Page ${p + 1} ---\n${doc.pages[p]}` : doc.pages[p])
        }
        budget -= used
        const count = shown.length
        if (count === total) {
          parts.push(`[${head}]\n${shown.join(f.kind === 'text' ? '' : '\n\n')}\n[End of file ${f.n}]`)
        } else {
          partial = true
          const what = f.kind === 'pdf' ? range(count + 1, total) : `the rest (${u || 'part'}s ${count + 1}–${total})`
          parts.push(
            `[${head}]\n${shown.join('\n\n')}${count ? '\n' : ''}[File ${f.n} continues: ${what} not included here because the file is long.` +
              `${tools ? ' Read them with read_file_pages, or search with find_in_file.' : ' Ask the user to send the part you need.'}]`
          )
        }
      } catch (e) {
        parts.push(`[${tag} could not be read: ${e.message || e}]`)
      }
    }
    const text = typeof m.content === 'string' ? m.content : ''
    m.content = `${parts.join('\n\n')}${text ? `\n\n${text}` : ''}`
    if (images.length) m.images = [...(m.images || []), ...images]
  }
  return { messages: out.map(({ files: _f, ...m }) => m), files, partial }
}

// Added to the system message when the chat has attachments.
export function fileInstructions(files, { tools }) {
  const list = files.map((f) => `${f.n}. "${f.name}" (${kindLabel[f.kind]})`).join('; ')
  return (
    `The user attached files: ${list}. Refer to them by name. If a file holds an assignment, worksheet or questions, ` +
    'answer every question in order, label each answer with its question number, show your working, and say which ' +
    'answers you are unsure of (if any). Solve in your reply, not in your thinking: think only long enough to know what ' +
    'is asked, then write the solutions in the chat question by question, so the user watches them being worked out. ' +
    'Read carefully: copy numbers and wording from the file exactly, and never invent ' +
    'content that is not in it.' +
    (tools ? ' Some files may be only partly included; use the file tools to read the rest before answering about it.' : '')
  )
}

// ---------- File tools (when the model supports tool calling) ----------

export const FILE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'read_file_pages',
      description: 'Read the text of some pages of an attached file (PDF pages, or parts of a text file).',
      parameters: {
        type: 'object',
        required: ['file', 'from'],
        properties: {
          file: { type: 'string', description: 'The file name or its number.' },
          from: { type: 'integer', description: 'First page, from 1.' },
          to: { type: 'integer', description: 'Last page (optional).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'view_file_page',
      description: 'Look at a PDF page as an image (for scans, formulas, diagrams, tables), or at an attached image.',
      parameters: {
        type: 'object',
        required: ['file'],
        properties: {
          file: { type: 'string', description: 'The file name or its number.' },
          page: { type: 'integer', description: 'Page number for PDFs.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_in_file',
      description: 'Find which pages of an attached file mention some words.',
      parameters: {
        type: 'object',
        required: ['file', 'words'],
        properties: { file: { type: 'string', description: 'The file name or its number.' }, words: { type: 'string' } },
      },
    },
  },
]

/**
 * The file toolset for src/agent.js. onStep({ label, state, detail }, index?) records what it read, for the reply.
 * Returns strings, or { content, images } for view_file_page.
 */
export function createFileToolset({ files, num_ctx, onStep }) {
  const pageBudget = Math.floor(num_ctx * 0.3) // tokens of page text per call
  const find = (ref) => {
    const s = String(ref ?? '').trim().replace(/^file\s*/i, '').replace(/^"|"$/g, '')
    return (
      files.find((f) => String(f.n) === s) ||
      files.find((f) => f.name.toLowerCase() === s.toLowerCase()) ||
      files.find((f) => f.name.toLowerCase().includes(s.toLowerCase()) && s.length >= 3) ||
      null
    )
  }
  const notFound = (ref) => `No attached file "${ref}". The files are: ${files.map((f) => `${f.n}. ${f.name}`).join(', ')}.`

  async function run(name, a) {
    const f = find(a.file)
    if (!f) return notFound(a.file)
    if (name === 'view_file_page') {
      const page = Math.max(1, Number(a.page) || 1)
      const i = onStep({ label: f.kind === 'pdf' ? `${f.name}, page ${page}` : f.name, state: 'running', type: 'view' })
      try {
        if (f.kind === 'image') {
          const img = await imageForModel(f.path)
          onStep({ state: 'done' }, i)
          return { content: `The image "${f.name}" is attached.`, images: [img] }
        }
        const fail = (msg) => {
          onStep({ state: 'error', detail: msg }, i)
          return msg
        }
        if (f.kind !== 'pdf') return fail(`"${f.name}" is a text file; use read_file_pages.`)
        const doc = await readFile(f)
        if (page > doc.pages.length) return fail(`"${f.name}" has ${doc.pages.length} pages.`)
        const img = await pdfPageImage(f.path, page)
        onStep({ state: 'done' }, i)
        return { content: `Page ${page} of "${f.name}" is attached as an image.`, images: [img] }
      } catch (e) {
        onStep({ state: 'error', detail: String(e.message || e) }, i)
        return `Could not show it: ${e.message || e}`
      }
    }
    if (f.kind === 'image') return `"${f.name}" is an image; use view_file_page.`
    const doc = await readFile(f)
    const total = doc.pages.length
    if (name === 'find_in_file') {
      const words = String(a.words || '').toLowerCase().split(/\s+/).filter((w) => w.length > 1)
      if (!words.length) return 'Give some words to look for.'
      const hits = doc.pages
        .map((t, p) => ({ p: p + 1, score: words.filter((w) => t.toLowerCase().includes(w)).length, t }))
        .filter((h) => h.score)
        .sort((x, y) => y.score - x.score || x.p - y.p)
        .slice(0, 8)
      onStep({
        label: `"${a.words}" in ${f.name}`,
        state: 'done',
        type: 'find',
        detail: hits.length ? `found on ${hits.length === 1 ? 'page' : 'pages'} ${hits.map((h) => h.p).sort((x, y) => x - y).join(', ')}` : 'not found',
      })
      if (!hits.length) return `No page of "${f.name}" mentions ${a.words}.`
      return hits
        .map((h) => {
          const at = h.t.toLowerCase().indexOf(words.find((w) => h.t.toLowerCase().includes(w)))
          return `Page ${h.p}: …${h.t.slice(Math.max(0, at - 120), at + 200).replace(/\s+/g, ' ')}…`
        })
        .join('\n')
    }
    // read_file_pages
    const from = Math.min(Math.max(1, Number(a.from) || 1), total)
    let to = Math.min(Math.max(from, Number(a.to) || from), total)
    const parts = []
    let used = 0
    for (let p = from; p <= to; p++) {
      const t = doc.scanned[p - 1]
        ? '(a scanned page: look at it with view_file_page)'
        : doc.garbled?.[p - 1]
          ? `(Its math didn't come through as text: look at the page with view_file_page for the numbers.)\n${doc.pages[p - 1]}`
          : doc.pages[p - 1]
      if (used + tokens(t) > pageBudget && parts.length) {
        to = p - 1
        break
      }
      used += tokens(t)
      parts.push(`--- Page ${p} ---\n${t}`)
    }
    onStep({ label: `${f.name}, ${range(from, to)}`, state: 'done', type: 'read' })
    const more = to < total ? `\n[${range(to + 1, total)} not shown yet.]` : ''
    return `"${f.name}" ${range(from, to)} of ${total}:\n${parts.join('\n\n')}${more}`
  }

  return { tools: FILE_TOOLS, run }
}
