// LaTeX (what the models write between $…$) → Word equations (docx Math), so finished .docx files show real
// fractions, powers and roots instead of code. Covers what homework uses: \frac, \sqrt, ^, _, \sum, \int, \left( \right),
// \text, Greek letters and the usual operators. Anything unknown is kept as plain text, never dropped.
import {
  MathRun,
  MathFraction,
  MathRadical,
  MathSuperScript,
  MathSubScript,
  MathSubSuperScript,
  MathRoundBrackets,
  MathSquareBrackets,
  MathCurlyBrackets,
  MathSum,
  MathIntegral,
} from 'docx'

const SYMBOLS = {
  times: '×', cdot: '⋅', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', sim: '∼', propto: '∝', infty: '∞', to: '→', rightarrow: '→', leftarrow: '←',
  Rightarrow: '⇒', Leftrightarrow: '⇔', implies: '⇒', iff: '⇔', degree: '°', circ: '∘', angle: '∠', triangle: '△',
  perp: '⊥', parallel: '∥', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', emptyset: '∅',
  forall: '∀', exists: '∃', partial: '∂', nabla: '∇', ldots: '…', cdots: '⋯', dots: '…', prime: '′', therefore: '∴',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ',
  upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ',
  Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', '%': '%', $: '$', '&': '&', '#': '#',
  _: '_', '{': '{', '}': '}', ',': ' ', ';': ' ', ':': ' ', '!': '', quad: '  ', qquad: '    ', ' ': ' ',
}
const FUNCS = ['sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'det', 'arcsin', 'arccos', 'arctan']
const IGNORE = ['displaystyle', 'textstyle', 'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'limits', 'nolimits', ',']
const TEXT_CMDS = ['text', 'textbf', 'textit', 'mathrm', 'mathbf', 'mathit', 'operatorname', 'mbox']

// Tokens: \command, {, }, ^, _, single characters (runs of letters/digits kept together).
function tokenize(s) {
  const out = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '\\') {
      const m = s.slice(i + 1).match(/^([A-Za-z]+|.)/)
      out.push({ cmd: m ? m[1] : '' })
      i += 1 + (m ? m[1].length : 0)
    } else if (/\s/.test(c)) {
      i++
    } else if (/[0-9.]/.test(c)) {
      const m = s.slice(i).match(/^[0-9.]+/)[0]
      out.push({ ch: m })
      i += m.length
    } else {
      out.push({ ch: c })
      i++
    }
  }
  return out
}

function parse(tokens) {
  let i = 0
  const peek = () => tokens[i]

  // A {group} or one token, as math components.
  function arg() {
    const t = tokens[i]
    if (!t) return []
    if (t.ch === '{') {
      i++
      const inner = list('}')
      i++ // the }
      return inner
    }
    return atom() || []
  }
  // Raw text of a {group} (for \text{…}).
  function rawArg() {
    if (peek()?.ch !== '{') return atomText()
    i++
    let depth = 1
    let s = ''
    while (i < tokens.length) {
      const t = tokens[i++]
      if (t.ch === '{') depth++
      if (t.ch === '}' && --depth === 0) break
      s += t.cmd !== undefined ? SYMBOLS[t.cmd] ?? t.cmd : t.ch
    }
    return s
  }
  function atomText() {
    const t = tokens[i++]
    return t ? (t.cmd !== undefined ? SYMBOLS[t.cmd] ?? t.cmd : t.ch) : ''
  }

  // One item, without scripts. Returns an array of components (or null at a closing token).
  function atom() {
    const t = tokens[i]
    if (!t) return null
    if (t.ch === '}') return null
    i++
    if (t.ch === '{') {
      const inner = list('}')
      i++
      return inner
    }
    if (t.ch === '(' || t.ch === '[' || (t.cmd === '{')) {
      const close = t.ch === '(' ? ')' : t.ch === '[' ? ']' : '}'
      const start = i
      const inner = list(close, true)
      if (tokens[i]?.ch === close || (close === '}' && tokens[i]?.cmd === '}')) {
        i++
        const B = t.ch === '(' ? MathRoundBrackets : t.ch === '[' ? MathSquareBrackets : MathCurlyBrackets
        return [new B({ children: inner })]
      }
      i = start // unbalanced: just the character
      return [new MathRun(t.ch || '{')]
    }
    if (t.cmd !== undefined) {
      const c = t.cmd
      if (IGNORE.includes(c)) {
        // \left( … \right): the bracket after it is read as a normal bracket.
        if ((c === 'right' || c === 'left') && tokens[i]?.ch === '.') i++
        return []
      }
      if (c === 'frac' || c === 'dfrac' || c === 'tfrac') {
        const numerator = arg()
        const denominator = arg()
        return [new MathFraction({ numerator, denominator })]
      }
      if (c === 'sqrt') {
        let degree
        if (peek()?.ch === '[') {
          i++
          degree = list(']')
          i++
        }
        return [new MathRadical({ children: arg(), ...(degree ? { degree } : {}) })]
      }
      if (c === 'sum' || c === 'int' || c === 'prod') {
        const { sub, sup } = scripts()
        const body = list(null, false, true)
        const opts = { children: body, ...(sub ? { subScript: sub } : {}), ...(sup ? { superScript: sup } : {}) }
        if (c === 'int') return [new MathIntegral(opts)]
        if (c === 'sum') return [new MathSum(opts)]
        return [new MathRun('∏'), ...body]
      }
      if (TEXT_CMDS.includes(c)) return [new MathRun(rawArg())]
      if (c === 'overline' || c === 'bar' || c === 'vec' || c === 'hat') return arg()
      if (FUNCS.includes(c)) return [new MathRun(c)]
      if (SYMBOLS[c] !== undefined) return SYMBOLS[c] ? [new MathRun(SYMBOLS[c])] : []
      return [new MathRun(c)]
    }
    return [new MathRun(t.ch)]
  }

  function scripts() {
    let sub
    let sup
    for (let k = 0; k < 2; k++) {
      if (peek()?.ch === '^') {
        i++
        sup = arg()
      } else if (peek()?.ch === '_') {
        i++
        sub = arg()
      }
    }
    return { sub, sup }
  }

  // Items until `close` (not consumed). stopAtOp: the body of \sum/\int ends at + or - or =.
  function list(close, bracket = false, stopAtOp = false) {
    const items = []
    while (i < tokens.length) {
      const t = tokens[i]
      if (close && (t.ch === close || (bracket && close === '}' && t.cmd === '}'))) break
      if (!close && t.ch === '}') break
      if (close === ')' && t.cmd === 'right' && tokens[i + 1]?.ch === ')') {
        i++ // \right) closes like )
        break
      }
      if (stopAtOp && items.length && /^[=+\-<>]$/.test(t.ch || '')) break
      const base = atom()
      if (base === null) break
      if (peek()?.ch === '^' || peek()?.ch === '_') {
        const { sub, sup } = scripts()
        // A script belongs to the last thing before it ("2x^2": only the x).
        const last = base.length ? [base.pop()] : [new MathRun('')]
        items.push(...base)
        if (sub && sup) items.push(new MathSubSuperScript({ children: last, subScript: sub, superScript: sup }))
        else if (sup) items.push(new MathSuperScript({ children: last, superScript: sup }))
        else items.push(new MathSubScript({ children: last, subScript: sub }))
      } else items.push(...base)
    }
    return items
  }

  return list(null)
}

// LaTeX → the children of a docx Math. Falls back to the source text if parsing fails.
export function latexToMath(latex) {
  try {
    const out = parse(tokenize(String(latex)))
    return out.length ? out : [new MathRun(String(latex))]
  } catch {
    return [new MathRun(String(latex))]
  }
}
