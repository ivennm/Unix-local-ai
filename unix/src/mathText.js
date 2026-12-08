// Maths in text the models write: shared by the chat (ChatView) and finished files (makeFiles.js).

// Prices aren't maths: "$5 and $10" would render " and " as a formula. A $ before a number is a price when no $
// closes it in the same paragraph, or when the text up to the next $ has no maths in it ("$2 \times 3$" is maths).
function escapePrices(line) {
  let out = ''
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === '$' && line[i - 1] !== '\\' && line[i + 1] === '$') {
      out += '$$'
      i += 2
      continue
    }
    if (c === '$' && line[i - 1] !== '\\') {
      const close = line.indexOf('$', i + 1)
      const inner = close > 0 ? line.slice(i + 1, close) : ''
      // "$3.6$" and "$12$" are numbers written as maths; "$5 and $10" are prices.
      // "$46,380** and **$47,913": text between two prices has bold markers or plain words (3+ letters outside
      // \commands), which a formula doesn't.
      const prose = /\*\*/.test(inner) || /(^|[^\\A-Za-z])[A-Za-z]{3,}/.test(inner.replace(/\\[A-Za-z]+(\{[^}]*\})?/g, ''))
      const price = /\d/.test(line[i + 1] || '') && (close < 0 || prose || !/[\\^_=+*/<>{}()|]|^[\d.,\s]+$/.test(inner))
      if (price) {
        out += '\\$'
        i++
        continue
      }
      if (close > 0) {
        out += line.slice(i, close + 1) // a formula: copy it whole, so its closing $ isn't looked at again
        i = close + 1
        continue
      }
    }
    out += c
    i++
  }
  return out
}

// Models write \( … \) and \[ … \] as often as $ … $; remark-math only reads dollars. Code is left alone.
export function mathDollars(text) {
  return String(text)
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_m, x) => `\n$$\n${x.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_m, x) => `$${x.trim()}$`)
            .split(/(\n[ \t]*\n)/) // paragraphs: inline maths may run over several lines, never past a blank line
            .map(escapePrices)
            .join('')
    )
    .join('')
}

// LaTeX → readable plain text, for places that can't show equations (slides, spreadsheet cells, PDF form fields):
// \frac{3}{4} → 3/4, x^{2} → x², \sqrt{x} → √x, \times → ×.
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ', '(': '⁽', ')': '⁾' }
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' }
const WORDS = {
  times: '×', cdot: '·', div: '÷', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
  infty: '∞', to: '→', rightarrow: '→', Rightarrow: '⇒', degree: '°', circ: '°', angle: '∠', pi: 'π', theta: 'θ',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', lambda: 'λ', mu: 'μ', sigma: 'σ', Sigma: 'Σ', omega: 'ω',
  Omega: 'Ω', phi: 'φ', rho: 'ρ', epsilon: 'ε', sum: 'Σ', int: '∫', partial: '∂', ldots: '…', cdots: '⋯', quad: ' ',
}
const group = '\\{((?:[^{}]|\\{[^{}]*\\})*)\\}'
export function latexToText(s) {
  let t = String(s)
  const script = (map) => (_m, x) => ([...x].every((c) => map[c]) ? [...x].map((c) => map[c]).join('') : `^${x.length === 1 ? x : `(${x})`}`)
  for (let k = 0; k < 3; k++) {
    t = t
      .replace(new RegExp(`\\\\d?frac${group}${group}`, 'g'), (_m, a, b) => `${/^\w+$/.test(a) ? a : `(${a})`}/${/^\w+$/.test(b) ? b : `(${b})`}`)
      .replace(new RegExp(`\\\\sqrt\\[(\\w+)\\]${group}`, 'g'), (_m, n, x) => `${n === '3' ? '∛' : `${n}√`}(${x})`)
      .replace(new RegExp(`\\\\sqrt${group}`, 'g'), (_m, x) => (/^\w+$/.test(x) ? `√${x}` : `√(${x})`))
      .replace(new RegExp(`\\\\(?:text|mathrm|textbf|mathbf|operatorname)${group}`, 'g'), '$1')
  }
  return t
    .replace(new RegExp(`\\^${group}`, 'g'), script(SUP))
    .replace(/\^(\w)/g, (_m, x) => SUP[x] || `^${x}`)
    .replace(new RegExp(`_${group}`, 'g'), (m, x) => script(SUB)(m, x).replace(/^\^/, '_'))
    .replace(/_(\w)/g, (_m, x) => SUB[x] || `_${x}`)
    .replace(/\\(left|right|displaystyle|,|;|!)/g, '')
    .replace(/\\([A-Za-z]+)/g, (m, w) => WORDS[w] ?? w)
    .replace(/\\([{}%$&#_])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Text with $…$ maths → plain text with the maths made readable.
export function plainMaths(text) {
  return String(text)
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, x) => latexToText(x))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, x) => latexToText(x))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, x) => latexToText(x))
    .replace(/\$([^$\n]+?)\$/g, (_m, x) => latexToText(x))
}
