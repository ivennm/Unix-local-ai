// Word, Excel and PowerPoint (files-plan.md, step 2): the text the model reads, and HTML for the preview panel.
// All in the page, so it works the same on the PC and on a phone. Libraries load the first time they're needed.

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// Only plain document tags survive: no scripts, styles, event handlers or javascript: links. Images only as data:.
const ALLOWED = new Set([
  'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tr', 'td', 'th', 'a', 'img', 'blockquote', 'pre', 'code', 'span', 'div', 'hr',
])
export function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const walk = (el) => {
    for (const child of [...el.children]) {
      const tag = child.tagName.toLowerCase()
      if (!ALLOWED.has(tag)) {
        if (['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta'].includes(tag)) child.remove()
        else child.replaceWith(...child.childNodes) // keep the text of unknown wrappers
        continue
      }
      for (const a of [...child.attributes]) {
        const n = a.name.toLowerCase()
        const ok =
          (n === 'href' && tag === 'a' && /^https?:/i.test(a.value)) ||
          (n === 'src' && tag === 'img' && /^data:image\//i.test(a.value)) ||
          ((n === 'colspan' || n === 'rowspan') && /^\d+$/.test(a.value)) ||
          n === 'alt'
        if (!ok) child.removeAttribute(a.name)
      }
      if (tag === 'a') child.setAttribute('target', '_blank')
      walk(child)
    }
  }
  walk(doc.body)
  return doc.body.innerHTML
}

// HTML → text that keeps the structure the model needs: headings, list items, table rows.
function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out = []
  const inline = (el) => el.textContent.replace(/\s+/g, ' ').trim()
  const block = (el) => {
    for (const c of el.children) {
      const tag = c.tagName.toLowerCase()
      if (/^h[1-6]$/.test(tag)) out.push(`${'#'.repeat(Number(tag[1]))} ${inline(c)}`)
      else if (tag === 'p') inline(c) && out.push(inline(c))
      else if (tag === 'ul' || tag === 'ol') {
        let n = 0
        for (const li of c.children) out.push(`${tag === 'ol' ? `${++n}.` : '-'} ${inline(li)}`)
      } else if (tag === 'table') {
        for (const tr of c.querySelectorAll('tr')) out.push(`| ${[...tr.children].map(inline).join(' | ')} |`)
      } else if (c.children.length) block(c)
      else if (inline(c)) out.push(inline(c))
    }
  }
  block(doc.body)
  return out.join('\n')
}

const PAGE_CHARS = 3000
function paginate(text) {
  const pages = []
  let cur = ''
  for (const line of String(text).split('\n')) {
    if (cur && cur.length + line.length > PAGE_CHARS) {
      pages.push(cur)
      cur = ''
    }
    cur += (cur ? '\n' : '') + line
  }
  if (cur || !pages.length) pages.push(cur)
  return pages
}

// ---------- Word ----------

let mammothLib
const mammoth = async () => (mammothLib ||= (await import('mammoth/mammoth.browser.js')).default)

// Word equations (OMML) → readable text like "s = ut + (1)/(2)gt²". mammoth drops equations entirely, which
// leaves "velocity () =" in the text and the preview; this puts them back in as plain text runs first.
const SUPS = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ' }
const SUBS = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' }
const script = (s, map, mark) => ([...s].every((c) => map[c]) ? [...s].map((c) => map[c]).join('') : `${mark}(${s})`)
const group = (s) => (/^[\w.]+$/.test(s) ? s : `(${s})`)
function ommlText(el) {
  const kids = [...el.children]
  const part = (name) => {
    const c = kids.find((k) => k.localName === name)
    return c ? ommlText(c) : ''
  }
  switch (el.localName) {
    case 't':
      return el.textContent
    case 'f':
      return `${group(part('num'))}/${group(part('den'))}`
    case 'sSup':
      return part('e') + script(part('sup'), SUPS, '^')
    case 'sSub':
      return part('e') + script(part('sub'), SUBS, '_')
    case 'sSubSup':
      return part('e') + script(part('sub'), SUBS, '_') + script(part('sup'), SUPS, '^')
    case 'rad': {
      const deg = part('deg')
      return `${deg === '3' ? '∛' : deg ? `${deg}√` : '√'}${group(part('e'))}`
    }
    case 'd': {
      const pr = kids.find((k) => k.localName === 'dPr')
      const val = (n) => [...(pr?.children || [])].find((k) => k.localName === n)?.getAttribute('m:val')
      const inner = kids.filter((k) => k.localName === 'e').map(ommlText).join(', ')
      return `${val('begChr') ?? '('}${inner}${val('endChr') ?? ')'}`
    }
    case 'nary': {
      const chr = [...(kids.find((k) => k.localName === 'naryPr')?.children || [])].find((k) => k.localName === 'chr')?.getAttribute('m:val') || '∫'
      const sub = part('sub')
      const sup = part('sup')
      return `${chr}${sub ? `_${group(sub)}` : ''}${sup ? `^${group(sup)}` : ''} ${part('e')}`
    }
    default:
      return el.localName.endsWith('Pr') ? '' : kids.map(ommlText).join('')
  }
}
async function docxWithoutEquations(bytes) {
  const JSZip = await jszip()
  const zip = await JSZip.loadAsync(bytes)
  const f = zip.file('word/document.xml')
  if (!f) return bytes
  const xml = await f.async('string')
  if (!xml.includes('<m:oMath')) return bytes
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
  for (const m of [...doc.getElementsByTagNameNS(M, 'oMath')]) {
    const r = doc.createElementNS(W, 'w:r')
    const t = doc.createElementNS(W, 'w:t')
    t.setAttribute('xml:space', 'preserve')
    t.textContent = ommlText(m).replace(/\s+/g, ' ')
    r.appendChild(t)
    m.replaceWith(r)
  }
  // A display equation's wrapper (m:oMathPara) now only holds runs: lift them into the paragraph.
  for (const p of [...doc.getElementsByTagNameNS(M, 'oMathPara')]) p.replaceWith(...[...p.childNodes].filter((n) => n.localName === 'r'))
  zip.file('word/document.xml', new XMLSerializer().serializeToString(doc))
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
}

export async function readDocx(raw) {
  const m = await mammoth()
  const bytes = await docxWithoutEquations(raw).catch(() => raw)
  const { value } = await m.convertToHtml({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) })
  const images = (value.match(/<img /g) || []).length
  const text = htmlToText(value) + (images ? `\n(The document also has ${images} picture${images === 1 ? '' : 's'}.)` : '')
  return { pages: paginate(text), html: sanitizeHtml(value) }
}

// ---------- Excel ----------

let excelLib
export const excel = async () => (excelLib ||= (await import('exceljs')).default)

const colName = (n) => {
  let s = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}
function cellText(cell) {
  const v = cell.value
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') {
    if (v.formula || v.sharedFormula) return { formula: v.formula || v.sharedFormula, result: v.result }
    if (v.richText) return v.richText.map((r) => r.text).join('')
    if (v.text) return v.text
    if (v instanceof Date) return v.toISOString().slice(0, 10)
    if (v.error) return v.error
  }
  return String(v)
}

const MAX_ROWS = 400 // per sheet for the model; the rest is summarised
export async function readXlsx(bytes) {
  const ExcelJS = await excel()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(bytes)
  const pages = []
  const sheets = []
  wb.eachSheet((ws) => {
    const rows = []
    const lines = [`## Sheet "${ws.name}" (${ws.rowCount} rows × ${ws.columnCount} columns)`]
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      const cells = []
      const html = []
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        const t = cellText(cell)
        const shown = typeof t === 'object' ? (t.result ?? `=${t.formula}`) : t
        html[c] = shown
        if (t === '' || shown === '') return
        cells.push(`${colName(c)}${r}=${typeof t === 'object' ? `=${t.formula} (${t.result ?? '?'})` : JSON.stringify(t).slice(1, -1)}`)
      })
      rows.push({ r, cells: html })
      if (r <= MAX_ROWS) lines.push(cells.length ? cells.join(' | ') : `(row ${r} empty)`)
    })
    if (ws.rowCount > MAX_ROWS) lines.push(`(${ws.rowCount - MAX_ROWS} more rows not shown)`)
    pages.push(...paginate(lines.join('\n')))
    sheets.push({ name: ws.name, rows, cols: ws.columnCount })
  })
  const html = sheets
    .map(
      (s) =>
        `<h3>${esc(s.name)}</h3><div class="sheet-wrap"><table class="sheet"><tr><th></th>${Array.from({ length: s.cols }, (_, i) => `<th>${colName(i + 1)}</th>`).join('')}</tr>` +
        s.rows
          .slice(0, 1000)
          .map((row) => `<tr><th>${row.r}</th>${Array.from({ length: s.cols }, (_, i) => `<td>${esc(row.cells[i + 1] ?? '')}</td>`).join('')}</tr>`)
          .join('') +
        '</table></div>'
    )
    .join('')
  return { pages: pages.length ? pages : [''], html }
}

// ---------- PowerPoint ----------

let zipLib
export const jszip = async () => (zipLib ||= (await import('jszip')).default)

const unescapeXml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')

export async function readPptx(bytes) {
  const JSZip = await jszip()
  const zip = await JSZip.loadAsync(bytes)
  const slides = Object.keys(zip.files)
    .map((n) => n.match(/^ppt\/slides\/slide(\d+)\.xml$/))
    .filter(Boolean)
    .map((m) => ({ n: Number(m[1]), file: m[0] }))
    .sort((a, b) => a.n - b.n)
  const out = []
  for (const s of slides) {
    const xml = await zip.file(s.file).async('string')
    // Each <a:p> is a line; its <a:t> runs are the text.
    const paras = [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)]
      .map((p) => [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => t[1]).join(''))
      .map((t) => unescapeXml(t).trim())
      .filter(Boolean)
    const notesFile = `ppt/notesSlides/notesSlide${s.n}.xml`
    let notes = ''
    if (zip.file(notesFile)) {
      // Without the slide-number field the notes page always has.
      const nx = (await zip.file(notesFile).async('string')).replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, '')
      notes = unescapeXml([...nx.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => t[1]).join(' ').trim())
      if (/^\d+$/.test(notes)) notes = ''
    }
    out.push({ n: s.n, paras, notes })
  }
  const pages = out.map((s) => `--- Slide ${s.n} ---\n${s.paras.join('\n')}${s.notes ? `\n(Speaker notes: ${s.notes})` : ''}`)
  const html = out
    .map(
      (s) =>
        `<div class="slide"><div class="slide-n">${s.n}</div>${s.paras.map((p, i) => (i === 0 ? `<h3>${esc(p)}</h3>` : `<p>${esc(p)}</p>`)).join('')}` +
        `${s.notes ? `<div class="slide-notes">${esc(s.notes)}</div>` : ''}</div>`
    )
    .join('')
  return { pages: pages.length ? pages : ['(No slides.)'], html }
}

// CSV → a table for the preview.
export function csvHtml(text) {
  const rows = String(text)
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(0, 1000)
    .map((l) => {
      const cells = []
      let cur = ''
      let q = false
      for (let i = 0; i < l.length; i++) {
        const c = l[i]
        if (c === '"' && l[i + 1] === '"' && q) {
          cur += '"'
          i++
        } else if (c === '"') q = !q
        else if ((c === ',' || c === '\t') && !q) {
          cells.push(cur)
          cur = ''
        } else cur += c
      }
      cells.push(cur)
      return cells
    })
  return `<div class="sheet-wrap"><table class="sheet">${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</table></div>`
}
