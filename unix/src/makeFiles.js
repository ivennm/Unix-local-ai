// Finished files (files-plan.md, step 3): the AI hands back real files. The model only supplies the content
// (Markdown with $maths$, or rows, or slides); Unix builds the file here in the page and stores it on the PC
// (Files\output, or the project's working folder). PDFs are printed by the PC (Chromium's print to PDF), so they
// look the same from a phone. Libraries load the first time a file of that kind is made.
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { mathDollars, plainMaths } from './mathText.js'
import { saveOutput, makePdf, mediaUrl, workspace } from './ollama.js'
import { excel } from './readOffice.js'
import { extOf, fileKind } from './attachments.js'

const TEXT_OUT = ['txt', 'md', 'csv', 'tsv', 'json', 'html', 'htm', 'css', 'js', 'mjs', 'jsx', 'ts', 'tsx', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'rb', 'php', 'sql', 'xml', 'yaml', 'yml', 'sh', 'bat', 'ps1', 'tex', 'svg']

async function bytesOf(path) {
  const r = await fetch(mediaUrl(path))
  if (!r.ok) throw new Error(`The file is missing (${r.status}).`)
  return new Uint8Array(await r.arrayBuffer())
}

// "Worksheet 3 (completed)" + ext, without characters Windows refuses.
function cleanName(name, ext) {
  let n = String(name || 'Document').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 120) || 'Document'
  if (ext && extOf(n) !== ext) {
    // "homework.pdf (completed)" → "homework (completed).pdf", not "homework.pdf (completed).pdf"
    n = n.replace(/\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|png|jpe?g)(?=[\s)_-])/gi, '').replace(/\.[A-Za-z0-9]{1,5}$/, '')
    n = `${n}.${ext}`
  }
  return n
}
const completedName = (orig, ext) => cleanName(`${String(orig).replace(/\.[^.]+$/, '')} (completed)`, ext)

// ---------- Markdown → syntax tree (shared by Word and PDF) ----------

// In a document, a single line break is meant as one ("Working: …" then "Answer: …" on the next line), while
// Markdown would join the lines. Lines that start lists, tables, headings or maths blocks are left as they are.
// A list marker needs a space after it: "*Answer:* 12" is italics, not a list.
const BLOCK_START = /^\s*(?:[-*+]\s|[-*_=]{3,}\s*$|[>|#]|\d+[.)]\s|\$\$|```|$)/
function keepLineBreaks(md) {
  const lines = String(md).split(/\r?\n/)
  let fence = false
  let maths = false
  return lines
    .map((line, i) => {
      if (/^\s*```/.test(line)) fence = !fence
      else if (/^\s*\$\$\s*$/.test(line)) maths = !maths
      if (fence || maths || /^\s*```/.test(line)) return line
      const next = lines[i + 1]
      if (next === undefined || !line.trim() || BLOCK_START.test(next) || /^\s*[|#]/.test(line) || /\s{2}$/.test(line)) return line
      return `${line}  ` // two spaces: a line break
    })
    .join('\n')
}
const prepare = (md) => keepLineBreaks(mathDollars(md))

const mdTree = (md) => {
  const proc = unified().use(remarkParse).use(remarkGfm).use(remarkMath)
  return proc.runSync(proc.parse(prepare(md)))
}

// ---------- PDF: Markdown → HTML (maths as MathML) → printed by the PC ----------

const PDF_CSS = `
@page { size: Letter; margin: 0.75in 0.8in; }
body { font-family: "Segoe UI", Calibri, Arial, sans-serif; font-size: 11.5pt; line-height: 1.5; color: #111; }
h1 { font-size: 20pt; margin: 0 0 10pt; } h2 { font-size: 15pt; margin: 18pt 0 6pt; } h3 { font-size: 12.5pt; margin: 14pt 0 4pt; }
h1, h2, h3 { break-after: avoid; } li, tr, .katex-display { break-inside: avoid; }
p { margin: 0 0 8pt; } ul, ol { margin: 0 0 8pt; padding-left: 22pt; }
table { border-collapse: collapse; margin: 8pt 0 10pt; } td, th { border: 1px solid #999; padding: 4pt 8pt; vertical-align: top; } th { background: #eee; }
code { font-family: Consolas, monospace; font-size: 10pt; background: #f2f2f2; padding: 0 2pt; }
pre { background: #f4f4f4; padding: 8pt; white-space: pre-wrap; font-size: 10pt; } pre code { background: none; padding: 0; }
blockquote { border-left: 3px solid #bbb; margin: 0 0 8pt; padding-left: 10pt; color: #444; }
math { font-family: "Cambria Math", "STIX Two Math", serif; font-size: 1.08em; }
/* Inline maths as a box, so lines of stacked fractions ("3/4 = 9/12" under "1/6 = 2/12") don't overlap. */
math:not([display="block"]) { display: inline-block; line-height: normal; vertical-align: middle; } mfrac { padding: 2pt 0; }
.katex-display { display: block; margin: 8pt 0; text-align: center; }
hr { border: 0; border-top: 1px solid #ccc; margin: 14pt 0; }
`
export async function markdownToHtml(md, title = '') {
  const [{ default: remarkRehype }, { default: rehypeKatex }, { default: rehypeStringify }] = await Promise.all([
    import('remark-rehype'),
    import('rehype-katex'),
    import('rehype-stringify'),
  ])
  const body = String(
    await unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkMath)
      .use(remarkRehype)
      .use(rehypeKatex, { output: 'mathml', throwOnError: false, strict: 'ignore' })
      .use(rehypeStringify)
      .process(prepare(md))
  )
  const t = String(title).replace(/[<&]/g, '')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title><style>${PDF_CSS}</style></head><body>${body}</body></html>`
}

// ---------- Word: Markdown → .docx with real equations ----------

async function markdownToDocx(md) {
  const D = await import('docx')
  const { latexToMath } = await import('./latexDocx.js')
  const tree = mdTree(md)
  let listInstance = 0

  const inlines = (nodes, marks = {}) =>
    nodes.flatMap((n) => {
      switch (n.type) {
        case 'text':
          return [new D.TextRun({ text: n.value.replace(/\n/g, ' '), ...marks })]
        case 'strong':
          return inlines(n.children, { ...marks, bold: true })
        case 'emphasis':
          return inlines(n.children, { ...marks, italics: true })
        case 'delete':
          return inlines(n.children, { ...marks, strike: true })
        case 'inlineCode':
          return [new D.TextRun({ text: n.value, font: 'Consolas', ...marks })]
        case 'inlineMath':
          return [new D.Math({ children: latexToMath(n.value) })]
        case 'break':
          return [new D.TextRun({ break: 1 })]
        case 'link':
          return [new D.ExternalHyperlink({ link: n.url, children: [new D.TextRun({ text: plainText(n), style: 'Hyperlink', ...marks })] })]
        default:
          return n.children ? inlines(n.children, marks) : n.value ? [new D.TextRun({ text: n.value, ...marks })] : []
      }
    })
  const plainText = (n) => (n.value ?? '') + (n.children || []).map(plainText).join('')

  const blocks = (nodes, ctx = {}) =>
    nodes.flatMap((n) => {
      switch (n.type) {
        case 'heading':
          return [new D.Paragraph({ heading: D.HeadingLevel[`HEADING_${Math.min(n.depth, 6)}`], children: inlines(n.children) })]
        case 'paragraph': {
          // A paragraph that is only maths ($$ on one line) is centred like a display equation.
          return [new D.Paragraph({ children: inlines(n.children), ...(ctx.indent ? { indent: { left: ctx.indent } } : {}), ...(ctx.para || {}) })]
        }
        case 'math':
          return [new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 80, after: 80 }, children: [new D.Math({ children: latexToMath(n.value) })] })]
        case 'list': {
          const instance = ++listInstance
          const level = ctx.level ?? 0
          return n.children.flatMap((item) => {
            const [first, ...rest] = item.children
            const head = first?.type === 'paragraph' ? first : null
            const para = n.ordered
              ? { numbering: { reference: 'numbered', level: Math.min(level, 2), instance } }
              : { bullet: { level: Math.min(level, 2) } }
            const prefix = item.checked === true ? [new D.TextRun('☑ ')] : item.checked === false ? [new D.TextRun('☐ ')] : []
            return [
              new D.Paragraph({ ...para, children: [...prefix, ...(head ? inlines(head.children) : [])] }),
              ...blocks(head ? rest : item.children, { level: level + 1, indent: 720 * (level + 1) }),
            ]
          })
        }
        case 'table':
          return [
            new D.Table({
              width: { size: 100, type: D.WidthType.PERCENTAGE },
              rows: n.children.map(
                (row, r) =>
                  new D.TableRow({
                    tableHeader: r === 0,
                    children: row.children.map(
                      (cell) =>
                        new D.TableCell({
                          ...(r === 0 ? { shading: { fill: 'EEEEEE', type: D.ShadingType.CLEAR, color: 'auto' } } : {}),
                          children: [new D.Paragraph({ children: inlines(cell.children, r === 0 ? { bold: true } : {}) })],
                        })
                    ),
                  })
              ),
            }),
            new D.Paragraph({ children: [] }),
          ]
        case 'code':
          return [
            new D.Paragraph({
              shading: { fill: 'F4F4F4', type: D.ShadingType.CLEAR, color: 'auto' },
              children: n.value.split('\n').flatMap((line, i) => [...(i ? [new D.TextRun({ break: 1 })] : []), new D.TextRun({ text: line, font: 'Consolas', size: 19 })]),
            }),
          ]
        case 'blockquote':
          return blocks(n.children, { ...ctx, indent: (ctx.indent || 0) + 567, para: { border: { left: { style: D.BorderStyle.SINGLE, size: 12, color: 'BBBBBB', space: 8 } } } })
        case 'thematicBreak':
          return [new D.Paragraph({ border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: 'CCCCCC', space: 1 } }, children: [] })]
        default:
          return n.children ? blocks(n.children, ctx) : []
      }
    })

  const doc = new D.Document({
    styles: { default: { document: { run: { font: 'Calibri', size: 23 }, paragraph: { spacing: { after: 120, line: 300 } } } } },
    numbering: {
      config: [
        {
          reference: 'numbered',
          levels: [0, 1, 2].map((level) => ({
            level,
            format: [D.LevelFormat.DECIMAL, D.LevelFormat.LOWER_LETTER, D.LevelFormat.LOWER_ROMAN][level],
            text: `%${level + 1}.`,
            alignment: D.AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children: blocks(tree.children) }],
  })
  return new Uint8Array(await (await D.Packer.toBlob(doc)).arrayBuffer())
}

// ---------- Excel ----------

function cellValue(v) {
  if (v === null || v === undefined) return null
  if (typeof v === 'number' || typeof v === 'boolean') return v
  if (typeof v === 'object') return v.formula ? { formula: String(v.formula).replace(/^=/, '') } : String(v.value ?? JSON.stringify(v))
  const s = String(v)
  if (s.startsWith('=') && s.length > 1) return { formula: s.slice(1) }
  if (/^-?\d+(\.\d+)?$/.test(s.trim()) && !/^0\d/.test(s.trim())) return Number(s)
  return plainMaths(s)
}

// "## Sheet" + Markdown table(s) → [{ name, rows }]. A table without a heading becomes "Sheet<n>".
// What the model sent → sheets, forgiving the usual slips: newlines written as "\n" (the whole table on one line),
// tables in "content" or as an array of sheets with the rows under another name, rows without the outer "|".
function sheetsFrom(a) {
  const asRows = (x) => {
    const rows = x?.rows ?? x?.data ?? x?.cells ?? x?.values
    return Array.isArray(rows) && rows.every(Array.isArray) ? rows : null
  }
  if (Array.isArray(a.sheets)) {
    const list = a.sheets
      .map((x, i) => (asRows(x) ? { name: String(x.name || x.title || `Sheet${i + 1}`), rows: asRows(x) } : typeof x === 'string' ? tablesToSheets(x)[0] : null))
      .filter((x) => x?.rows?.length)
    if (list.length) return list
  }
  let md = String(a.tables ?? a.content ?? a.table ?? a.markdown ?? '')
  if (!md.includes('\n') && md.includes('\\n')) md = md.replace(/\\n/g, '\n')
  let sheets = tablesToSheets(md)
  // Rows written without the outer pipes ("Day | Biology | Maths"): add them.
  if (!sheets.length && /\S\s*\|\s*\S/.test(md)) sheets = tablesToSheets(md.split(/\r?\n/).map((l) => (/\|/.test(l) && !/^\s*#/.test(l) ? `|${l.trim()}|` : l)).join('\n'))
  return sheets
}

function tablesToSheets(md) {
  const sheets = []
  let cur = null
  const cells = (line) => {
    const out = []
    let cell = ''
    const body = line.trim().replace(/^\|/, '').replace(/\|$/, '')
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\' && body[i + 1] === '|') {
        cell += '|'
        i++
      } else if (body[i] === '|') {
        out.push(cell.trim())
        cell = ''
      } else cell += body[i]
    }
    out.push(cell.trim())
    return out.map((c) => c.replace(/^\*\*(.*)\*\*$/, '$1').replace(/^`(.*)`$/, '$1'))
  }
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^#{1,6}\s+(.+)/)
    if (h) {
      cur = { name: h[1].trim(), rows: [] }
      sheets.push(cur)
      continue
    }
    if (!/^\s*\|/.test(line)) continue
    if (/^\s*\|?\s*:?-{2,}/.test(line) && !/[A-Za-z0-9=]/.test(line.replace(/-/g, ''))) continue // the |---| line
    if (!cur) {
      cur = { name: `Sheet${sheets.length + 1}`, rows: [] }
      sheets.push(cur)
    }
    cur.rows.push(cells(line))
  }
  return sheets.filter((x) => x.rows.length)
}

// "# Title", "## Slide", "- point", "Notes: …" → { title, slides: [{ title, points, notes }] }.
function outlineToSlides(md) {
  let title = ''
  const slides = []
  let cur = null
  let inNotes = false
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    const h1 = line.match(/^#\s+(.+)/)
    const h = line.match(/^#{2,6}\s+(.+)/)
    if (h1 && !title && !slides.length) {
      title = h1[1].trim()
      continue
    }
    if (h || h1) {
      cur = { title: (h || h1)[1].trim().replace(/^Slide\s*\d+\s*[:.-]\s*/i, ''), points: [], notes: '' }
      slides.push(cur)
      inNotes = false
      continue
    }
    const notes = line.match(/^\s*\**(?:speaker\s+)?notes\**\s*:\**\s*(.*)$/i)
    if (notes) {
      if (!cur) continue
      cur.notes = notes[1].trim()
      inNotes = true
      continue
    }
    if (!cur) {
      cur = { title: '', points: [], notes: '' }
      slides.push(cur)
    }
    if (inNotes && !/^\s*[-*•]\s+/.test(line)) cur.notes += ` ${line.trim()}`
    else {
      inNotes = false
      cur.points.push(line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    }
  }
  return { title, slides }
}

async function makeSpreadsheet(sheets) {
  const ExcelJS = await excel()
  const wb = new ExcelJS.Workbook()
  const used = new Set()
  for (const [k, sh] of (Array.isArray(sheets) ? sheets : []).entries()) {
    let name = String(sh?.name || `Sheet${k + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Sheet${k + 1}`
    while (used.has(name.toLowerCase())) name = `${name.slice(0, 28)} ${k + 1}`
    used.add(name.toLowerCase())
    const ws = wb.addWorksheet(name)
    const rows = Array.isArray(sh?.rows) ? sh.rows : []
    rows.forEach((row, i) => {
      const r = ws.addRow((Array.isArray(row) ? row : [row]).map(cellValue))
      if (i === 0 && rows.length > 1) {
        r.font = { bold: true }
        r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEEEEE' } }
      }
    })
    ws.columns.forEach((col) => {
      let w = 8
      col.eachCell?.({ includeEmpty: false }, (c) => {
        const v = c.value
        w = Math.max(w, String(v && typeof v === 'object' ? (v.formula ? '0000000000' : '') : (v ?? '')).length + 2)
      })
      col.width = Math.min(w, 50)
    })
    if (rows.length > 1) ws.views = [{ state: 'frozen', ySplit: 1 }]
  }
  if (!wb.worksheets.length) wb.addWorksheet('Sheet1')
  wb.calcProperties = { fullCalcOnLoad: true }
  return new Uint8Array(await wb.xlsx.writeBuffer())
}

// cells: { "B2": 5, "Sheet2!C4": "=SUM(A1:A3)" } on a copy of an attached workbook.
async function fillSpreadsheet(path, cells) {
  const ExcelJS = await excel()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await bytesOf(path))
  let n = 0
  const bad = []
  for (const [ref, v] of Object.entries(cells || {})) {
    const m = String(ref).match(/^(?:'?(.+?)'?!)?\$?([A-Za-z]{1,3})\$?(\d+)$/)
    const ws = m && (m[1] ? wb.getWorksheet(m[1]) : wb.worksheets[0])
    if (!ws) {
      bad.push(ref)
      continue
    }
    ws.getCell(`${m[2].toUpperCase()}${m[3]}`).value = cellValue(v)
    n++
  }
  wb.calcProperties = { ...(wb.calcProperties || {}), fullCalcOnLoad: true } // Excel works out the new formulas on open
  return { bytes: new Uint8Array(await wb.xlsx.writeBuffer()), n, bad }
}

// ---------- PowerPoint ----------

// Slides have no Markdown: **bold**, _italic_ and `code` markers are taken out, maths made readable.
const slideText = (s) =>
  plainMaths(String(s ?? ''))
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')

async function makePresentation(title, slides) {
  const PptxGenJS = (await import('pptxgenjs')).default
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE' // 13.33 × 7.5 in
  const ink = '1F2937'
  const accent = '3B6EA8'
  if (title) {
    const s = pptx.addSlide()
    s.background = { color: 'F7F7F5' }
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.25, h: 7.5, fill: { color: accent }, line: { color: accent } })
    s.addText(slideText(title), { x: 0.9, y: 2.6, w: 11.5, h: 1.4, fontSize: 40, bold: true, color: ink, fontFace: 'Segoe UI' })
  }
  for (const sl of Array.isArray(slides) ? slides : []) {
    const s = pptx.addSlide()
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.12, fill: { color: accent }, line: { color: accent } })
    s.addText(slideText(sl?.title), { x: 0.6, y: 0.35, w: 12.1, h: 0.95, fontSize: 30, bold: true, color: ink, fontFace: 'Segoe UI' })
    const points = (Array.isArray(sl?.points) ? sl.points : String(sl?.points || '').split('\n')).filter((p) => String(p).trim())
    if (points.length) {
      s.addText(
        points.map((p) => ({ text: slideText(String(p).replace(/^\s*[-*•]\s*/, '')), options: { bullet: true, breakLine: true } })),
        { x: 0.8, y: 1.5, w: 11.8, h: 5.5, fontSize: points.length > 6 ? 18 : 22, color: ink, valign: 'top', paraSpaceAfter: 10, fontFace: 'Segoe UI' }
      )
    }
    if (sl?.notes) s.addNotes(slideText(sl.notes))
  }
  return new Uint8Array(await pptx.write({ outputType: 'arraybuffer' }))
}

// ---------- PDF forms ----------

// The standard PDF fonts only have Western characters: make the rest readable instead of failing.
const WINANSI = { '≤': '<=', '≥': '>=', '≠': '!=', '≈': '~', '√': 'sqrt', π: 'pi', θ: 'theta', '∞': 'infinity', '→': '->', '⇒': '=>', '⋅': '·', '−': '-', '⁴': '^4', '⁵': '^5', '⁶': '^6', '⁷': '^7', '⁸': '^8', '⁹': '^9', '⁰': '^0', 'ⁿ': '^n' }
const winAnsi = (s) =>
  plainMaths(String(s))
    .replace(/[^\x00-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g, (c) => WINANSI[c] ?? '?')

async function fillPdfForm(path, values) {
  const L = await import('pdf-lib')
  const pdf = await L.PDFDocument.load(await bytesOf(path), { ignoreEncryption: true })
  const form = pdf.getForm()
  const done = []
  const bad = []
  for (const [name, raw] of Object.entries(values || {})) {
    let field
    try {
      field = form.getField(name)
    } catch {
      bad.push(`"${name}" (no such field)`)
      continue
    }
    const v = typeof raw === 'string' ? raw : JSON.stringify(raw)
    try {
      if (field instanceof L.PDFTextField) field.setText(winAnsi(v))
      else if (field instanceof L.PDFCheckBox) (/^(true|yes|x|1|on|checked)$/i.test(v.trim()) ? field.check() : field.uncheck())
      else if (field instanceof L.PDFRadioGroup || field instanceof L.PDFDropdown || field instanceof L.PDFOptionList) {
        const opts = field.getOptions()
        const pick = opts.find((o) => o.toLowerCase() === v.trim().toLowerCase()) || opts.find((o) => o.toLowerCase().includes(v.trim().toLowerCase()))
        if (pick) field.select(pick)
        else if (field instanceof L.PDFDropdown && field.isEditable()) field.select(winAnsi(v))
        else throw new Error(`choose one of: ${opts.join(', ')}`)
      } else throw new Error('this kind of field can’t be filled')
      done.push(name)
    } catch (e) {
      bad.push(`"${name}" (${e.message || e})`)
    }
  }
  return { bytes: await pdf.save(), done, bad }
}

// ---------- The tools ----------

const DOC_TOOL = {
  type: 'function',
  function: {
    name: 'create_document',
    description:
      'Create a file for the user: a PDF or Word document (written in Markdown, with maths as $…$ LaTeX), or a text/code file (.txt, .md, .csv, .html, .py, …). Use it for completed assignments, reports, letters, notes or code the user asked to have as a file.',
    parameters: {
      type: 'object',
      required: ['name', 'content'],
      properties: {
        name: { type: 'string', description: 'File name with extension, e.g. "Worksheet 3 (completed).pdf" or "essay.docx".' },
        content: { type: 'string', description: 'The whole content. For .pdf and .docx: Markdown with headings, lists, tables and $maths$.' },
      },
    },
  },
}
// Text arguments only: models (Gemma especially) often fail to write nested lists of objects as tool arguments,
// and Ollama then drops the call. Markdown tables and outlines they write reliably.
const SHEET_TOOL = {
  type: 'function',
  function: {
    name: 'create_spreadsheet',
    description: 'Create an Excel workbook (.xlsx) from Markdown tables. Cells that start with "=" are real Excel formulas (A1 is the first header cell).',
    parameters: {
      type: 'object',
      required: ['name', 'tables'],
      properties: {
        name: { type: 'string', description: 'File name, e.g. "Budget.xlsx".' },
        tables: {
          type: 'string',
          description: 'One Markdown table per sheet, each after a "## Sheet name" line. Example:\n## Budget\n| Item | Cost |\n|---|---|\n| Rent | 900 |\n| Total | =SUM(B2:B2) |',
        },
      },
    },
  },
}
const SLIDES_TOOL = {
  type: 'function',
  function: {
    name: 'create_presentation',
    description: 'Create a PowerPoint presentation (.pptx) from an outline.',
    parameters: {
      type: 'object',
      required: ['name', 'outline'],
      properties: {
        name: { type: 'string', description: 'File name, e.g. "Photosynthesis.pptx".' },
        outline: {
          type: 'string',
          description: 'Markdown: "# Title" for the title slide (optional), then "## Slide title" for each slide with "- point" lines under it, and "Notes: …" for its speaker notes.',
        },
      },
    },
  },
}
const FORM_TOOL = {
  type: 'function',
  function: {
    name: 'fill_pdf_form',
    description: 'Fill in the fields of an attached fillable PDF form and save a completed copy (the original stays as it was).',
    parameters: {
      type: 'object',
      required: ['file', 'values'],
      properties: {
        file: { type: 'string', description: 'The attached PDF, by name or number.' },
        values: { type: 'object', description: 'Field name → value, e.g. { "Name": "Ana", "Q1": "42", "Agree": "yes" }. Use the exact field names listed with the file.' },
      },
    },
  },
}
const FILL_SHEET_TOOL = {
  type: 'function',
  function: {
    name: 'fill_spreadsheet',
    description: 'Fill cells of an attached Excel workbook and save a completed copy, keeping everything else in it.',
    parameters: {
      type: 'object',
      required: ['file', 'cells'],
      properties: {
        file: { type: 'string', description: 'The attached workbook, by name or number.' },
        cells: { type: 'object', description: 'Cell → value, e.g. { "C2": 42, "C3": "=B3*2", "Sheet2!A1": "Done" }.' },
      },
    },
  },
}

/**
 * Tools that make files. files: the chat's numbered attachments (for filling forms and workbooks).
 * onStep: like the file tools (shown above the reply). onOutput(file): a file was made → shown in the reply and the
 * preview. projectId: finished files go into that project's working folder when it has one; onChange(change) then
 * lists them with the reply's folder changes, so Undo removes them.
 */
export function createDocToolset({ files = [], projectId = null, onStep, onOutput, onChange }) {
  const forms = files.filter((f) => f.kind === 'pdf' && f.fields?.length)
  const books = files.filter((f) => f.kind === 'xlsx')
  const tools = [DOC_TOOL, SHEET_TOOL, SLIDES_TOOL, ...(forms.length ? [FORM_TOOL] : []), ...(books.length ? [FILL_SHEET_TOOL] : [])]
  const find = (ref, list) => {
    const s = String(ref ?? '').trim().replace(/^file\s*/i, '').replace(/^"|"$/g, '').toLowerCase()
    return list.find((f) => String(f.n) === s) || list.find((f) => f.name.toLowerCase() === s) || list.find((f) => s.length >= 3 && f.name.toLowerCase().includes(s)) || null
  }

  async function store(name, bytes, step) {
    const r = await saveOutput(name, bytes, projectId)
    if (!r?.ok) throw new Error(r?.error || 'Could not save the file.')
    const file = { ...r.file, kind: fileKind(r.file.name), output: true }
    noteChange(r.change, file)
    onStep({ state: 'done', label: file.name }, step)
    onOutput(file)
    const where = r.inWorkspace ? 'in the project’s working folder' : 'in Unix’s Files folder'
    return `Saved "${file.name}" (${Math.max(1, Math.round(file.size / 1024))} KB) ${where}. The user can see and download it now, so don't repeat its contents. Reply with a short note on what the file contains; mention anything you were unsure of only if there is something.`
  }

  const noteChange = (change, file) => {
    if (change && onChange) onChange({ id: change.id, rel: change.rel, path: file.path, action: change.action, kind: file.kind })
  }

  // A text or code file in a working folder is written like write_file: same name, replaced if it exists (a
  // coding agent fixing todo.js must not get "todo (2).js"), and undoable.
  async function storeInFolder(fileName, text, step) {
    const r = await workspace('write', projectId, fileName, text)
    if (!r?.ok) throw new Error(r?.error || 'Could not save the file.')
    const file = { name: r.rel, path: r.path, size: r.size, kind: fileKind(r.rel), output: true }
    noteChange(r.change, file)
    onStep({ state: 'done', label: file.name }, step)
    onOutput(file)
    return `Saved "${file.name}" in the working folder${r.change?.action === 'changed' ? ' (replacing the old version)' : ''}. The user can see it now, so don't repeat its contents.`
  }

  async function run(name, a) {
    const label = String(a.name || a.file || 'file')
    const step = onStep({ label, state: 'running', type: 'make' })
    const fail = (msg) => {
      onStep({ state: 'error', detail: msg }, step)
      return `Could not make the file: ${msg}`
    }
    try {
      if (name === 'create_document') {
        let ext = extOf(a.name)
        if (!['pdf', 'docx', ...TEXT_OUT].includes(ext)) ext = 'pdf'
        const fileName = cleanName(a.name, ext)
        const content = String(a.content ?? '')
        if (!content.trim()) return fail('the content is empty.')
        if (ext === 'pdf') {
          const r = await makePdf(fileName, await markdownToHtml(content, fileName.replace(/\.pdf$/i, '')), projectId)
          if (!r?.ok) return fail(r?.error || 'printing the PDF failed.')
          const file = { ...r.file, kind: 'pdf', output: true }
          noteChange(r.change, file)
          onStep({ state: 'done', label: file.name }, step)
          onOutput(file)
          return `Saved "${file.name}". The user can see and download it now, so don't repeat its contents. Reply with a short note on what the file contains; mention anything you were unsure of only if there is something.`
        }
        if (ext === 'docx') return await store(fileName, await markdownToDocx(content), step)
        const text = ext === 'txt' ? plainMaths(content) : content
        if (projectId) {
          // Keep subfolders ("src/app.js"); workspace.cjs checks the path stays inside the folder.
          const parts = String(a.name || '').split(/[\\/]/)
          const dirs = parts.slice(0, -1).filter((d) => d.trim() && d !== '.').map((d) => cleanName(d))
          return await storeInFolder([...dirs, cleanName(parts.pop(), ext)].join('/'), text, step)
        }
        return await store(fileName, new TextEncoder().encode(text), step)
      }
      if (name === 'create_spreadsheet') {
        const sheets = sheetsFrom(a)
        if (!sheets.length) {
          console.debug('create_spreadsheet: no table in', a)
          const got = String(a.tables ?? a.content ?? JSON.stringify(a)).slice(0, 160)
          return fail(`no table found (received: ${got}). Put the tables in "tables" as text: a "## Sheet name" line, then a Markdown table with one row per line, each starting and ending with "|".`)
        }
        return await store(cleanName(a.name, 'xlsx'), await makeSpreadsheet(sheets), step)
      }
      if (name === 'create_presentation') {
        const { title, slides } = Array.isArray(a.slides) ? { title: a.title, slides: a.slides } : outlineToSlides(String(a.outline ?? a.content ?? ''))
        if (!slides.length && !title) return fail('the outline is empty. Use "## Slide title" lines with "- point" lines under them.')
        return await store(cleanName(a.name, 'pptx'), await makePresentation(title, slides), step)
      }
      if (name === 'fill_pdf_form') {
        const f = find(a.file, forms)
        if (!f) return fail(`no attached fillable form "${a.file}". Forms: ${forms.map((x) => x.name).join(', ')}.`)
        const r = await fillPdfForm(f.path, typeof a.values === 'string' ? JSON.parse(a.values) : a.values)
        if (!r.done.length) return fail(`no field was filled. ${r.bad.join('; ')}`)
        const msg = await store(completedName(f.name, 'pdf'), r.bytes, step)
        return `${msg}${r.bad.length ? ` These fields were not filled: ${r.bad.join('; ')}.` : ''}`
      }
      if (name === 'fill_spreadsheet') {
        const f = find(a.file, books)
        if (!f) return fail(`no attached workbook "${a.file}".`)
        const r = await fillSpreadsheet(f.path, typeof a.cells === 'string' ? JSON.parse(a.cells) : a.cells)
        if (!r.n) return fail(`no cell was filled. ${r.bad.length ? `Unknown: ${r.bad.join(', ')}` : ''}`)
        const msg = await store(completedName(f.name, 'xlsx'), r.bytes, step)
        return `${msg}${r.bad.length ? ` Not filled (unknown cell or sheet): ${r.bad.join(', ')}.` : ''}`
      }
      return fail(`unknown tool ${name}`)
    } catch (e) {
      return fail(String(e.message || e))
    }
  }
  return { tools, run }
}

// Added to the system message when the document tools are offered.
export function docInstructions({ hasFiles, forms, books }) {
  return (
    'You can create files with create_document (PDF, Word, text or code), create_spreadsheet and create_presentation. ' +
    'Make a file only when the user asks for one (a document, file, PDF, Word, Excel, slides, "a completed version"), ' +
    (hasFiles
      ? 'or when they ask you to do, complete or finish an attached assignment (an assignment sent with no request, or with ' +
        'just "this", counts as asking): first write the full solutions in the chat, question by question with the working, ' +
        'then hand back the completed version as a file with the same solutions ' +
        '(a Word file only for a Word assignment; for a PDF, photo or anything else, a PDF), every question followed by its answer and working. ' +
        'When they ask for help with it, or to explain or check it, teach in the chat instead: the working step by step and the answers, no file. '
      : '') +
    (forms ? 'For an attached fillable PDF form, use fill_pdf_form with its exact field names instead of a new PDF. ' : '') +
    (books ? 'For an attached Excel workbook, use fill_spreadsheet to fill its cells. ' : '') +
    'For other files, put the full content in the file and keep your chat reply short. Otherwise just answer in the chat.'
  )
}
