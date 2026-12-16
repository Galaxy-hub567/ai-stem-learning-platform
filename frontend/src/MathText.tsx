import { memo, type ReactNode } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import './math.css'

const LATEX_CMD_NAMES =
  'frac|dfrac|tfrac|sqrt|Delta|delta|theta|Theta|alpha|beta|gamma|Gamma|pi|Pi|omega|Omega|mu|lambda|Lambda|sigma|Sigma|phi|Phi|varphi|psi|rho|tau|eta|epsilon|varepsilon|text|mathrm|mathbf|mathit|bar|vec|hat|tilde|overline|underline|ln|log|sin|cos|tan|cot|sec|csc|exp|lim|sum|int|prod|cdot|times|div|pm|mp|le|ge|leq|geq|ne|neq|approx|equiv|sim|propto|infty|to|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|rightleftharpoons|triangle|angle|perp|parallel|circ|degree|ce|xlongequal|xrightarrow|xleftarrow|left|right|quad|qquad|partial|nabla|forall|exists|in|notin|subset|subseteq|cup|cap'

const BRACE1 = '\\{[^{}]*\\}'
const BRACE2 = `\\{(?:[^{}]|${BRACE1})*\\}`
const BRACE3 = `\\{(?:[^{}]|${BRACE2})*\\}`

const DOUBLE_ESC_CMD_RE = new RegExp(`\\\\\\\\(${LATEX_CMD_NAMES})\\b`, 'g')
const BARE_LATEX_EXPR_RE = new RegExp(
  `(?:[A-Za-z0-9_()'^·*+\\-−=<>.,/\\s]{0,16})\\\\(?:${LATEX_CMD_NAMES})(?:\\b|(?=[_{^\\s]))(?:\\s*(?:${BRACE3}|\\[[^{}\\]]*\\]|[_^](?:${BRACE2}|[A-Za-z0-9\\u4e00-\\u9fff])|\\\\(?:${LATEX_CMD_NAMES})\\b|[0-9A-Za-z'().,+\\-−=<>/*·|]))*`,
  'g',
)

// Standalone ASCII function/power/braced-subscript formulas commonly found in card titles & notes
// (e.g., `f(x)=a·e^x−x²`, `f(x)=a*e^x - x^2`, `ln(x)−ax+1`, `e^x`, `x^2`, `x_{末}`, `10^{-5}`)
const INLINE_FUNC_RE =
  /(?<![A-Za-z0-9_/.:])(?:(?:[fghFGH]'?\([a-zA-Z]\)\s*=\s*(?=[^，。；;、\n\u4e00-\u9fff]*(?:[·*^²³]|ln\(|exp\(|sin\(|cos\())[0-9A-Za-z'()·*+\-−^²³/. ]+)|(?:(?:ln|log|exp|sin|cos|tan)\([a-zA-Z0-9+\-−·* ]+\)(?:\s*[+\-−]\s*[0-9A-Za-z·*^²³()]+)+)|(?:\b(?:[a-zA-Z]|10)\^(?:\{[^{}]+\}|-?[0-9a-zA-Z]+(?![A-Za-z0-9_])))|(?:\b[a-zA-Z]_\{[^{}]+\}))/g

function normalizeLatexSource(source: string): string {
  let s = source.trim()
  // Repair accidental double-escaped commands (e.g. `\\frac`, `\\Delta`)
  s = s.replace(DOUBLE_ESC_CMD_RE, '\\$1')
  // Repair common LLM non-standard macros
  s = s.replace(/\\degree\b/g, '^{\\circ}')
  s = s.replace(/\\ce\{([^{}]+)\}/g, '\\mathrm{$1}')
  s = s.replace(/\\xlongequal\{([^{}]*)\}/g, '\\stackrel{$1}{=}')
  s = s.replace(/\\parallelsum\b/g, '\\parallel')
  // Wrap bare Chinese characters inside subscripts/superscripts so KaTeX renders cleanly
  s = s.replace(/([_^])\{([^{}]*[\u4e00-\u9fff][^{}]*)\}/g, (full, op, inner: string) =>
    /\\text|\\mathrm/.test(inner) ? full : `${op}{\\text{${inner}}}`,
  )
  // Normalize Unicode math punctuation inside LaTeX spans
  s = s
    .replace(/−/g, '-')
    .replace(/·/g, '\\cdot ')
    .replace(/×/g, '\\times ')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/≠/g, '\\ne ')
    .replace(/±/g, '\\pm ')
    .replace(/∞/g, '\\infty ')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
  // Replace explicit multiplication `*` between math symbols with `\cdot `
  s = s.replace(/([0-9A-Za-z)\]}])\s*\*\s*([0-9A-Za-z([\\])/g, '$1 \\cdot $2')
  return s
}

function autoWrapPlainSegment(segment: string): string {
  if (!segment) return segment
  // Protect inline backtick code spans and URLs from math auto-wrapping
  const parts = segment.split(/(`[^`\n]+`|https?:\/\/[^\s)）>》」』"']+)/g)
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part
      // 0. Repair accidental double-escaped LaTeX commands in prose (`\\frac` -> `\frac`)
      let next = part.replace(DOUBLE_ESC_CMD_RE, '\\$1')
      // 1. Wrap any bare LaTeX commands (e.g., `\frac{1}{2}`, `\Delta H`, `\theta`)
      next = next.replace(BARE_LATEX_EXPR_RE, (m) => {
        let core = m.trim()
        if (!core || core.startsWith('http')) return m
        const startIdx = m.indexOf(core)
        const leadingSpace = m.slice(0, startIdx)
        let trailingSpace = m.slice(startIdx + core.length)
        while (core.endsWith('.') || core.endsWith(',')) {
          trailingSpace = core.slice(-1) + trailingSpace
          core = core.slice(0, -1)
        }
        if (!core) return m
        return `${leadingSpace}$${core}$${trailingSpace}`
      })
      // 2. Wrap bare inline formulas/powers outside already-wrapped `$...$` spans
      const subParts = next.split(/(\$[^$\n]+\$)/g)
      next = subParts
        .map((sp, j) => {
          if (j % 2 === 1) return sp
          return sp.replace(INLINE_FUNC_RE, (m) => {
            let core = m.trim()
            if (!core) return m
            const startIdx = m.indexOf(core)
            const lead = m.slice(0, startIdx)
            let trail = m.slice(startIdx + core.length)
            while (core.endsWith('.')) {
              trail = '.' + trail
              core = core.slice(0, -1)
            }
            if (!core) return m
            return `${lead}$${core}$${trail}`
          })
        })
        .join('')
      return next
    })
    .join('')
}

const PLAIN_SUP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  x: 'ˣ',
  n: 'ⁿ',
}
const PLAIN_SUB: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
}

const PLAIN_CMD_MAP: Record<string, string> = {
  Delta: 'Δ',
  delta: 'δ',
  theta: 'θ',
  Theta: 'Θ',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  Gamma: 'Γ',
  pi: 'π',
  Pi: 'Π',
  omega: 'ω',
  Omega: 'Ω',
  mu: 'μ',
  lambda: 'λ',
  Lambda: 'Λ',
  sigma: 'σ',
  Sigma: 'Σ',
  phi: 'φ',
  Phi: 'Φ',
  varphi: 'φ',
  psi: 'ψ',
  rho: 'ρ',
  tau: 'τ',
  eta: 'η',
  epsilon: 'ε',
  varepsilon: 'ε',
  cdot: '·',
  times: '×',
  div: '÷',
  pm: '±',
  mp: '∓',
  le: '≤',
  leq: '≤',
  ge: '≥',
  geq: '≥',
  ne: '≠',
  neq: '≠',
  approx: '≈',
  equiv: '≡',
  sim: '∼',
  propto: '∝',
  infty: '∞',
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  Leftrightarrow: '⇔',
  rightleftharpoons: '⇌',
  triangle: '△',
  angle: '∠',
  perp: '⊥',
  parallel: '∥',
  circ: '°',
  degree: '°',
  ln: 'ln',
  log: 'log',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  cot: 'cot',
  exp: 'exp',
  lim: 'lim',
}

// Plain-text renderer for native browser surfaces that cannot host KaTeX HTML
// (`<option>`, `document.title`, `<canvas>` fillText, `title=""` tooltips, toast alerts).
export function plainMathLabel(raw: string): string {
  if (!raw) return ''
  let s = raw
    .replace(/\\\\\(/g, '')
    .replace(/\\\\\)/g, '')
    .replace(/\\\\\[/g, '')
    .replace(/\\\\\]/g, '')
    .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$\n]+)\$/g, '$1')
  s = s.replace(DOUBLE_ESC_CMD_RE, '\\$1')
  // Unwrap \text{}, \mathrm{}, \mathbf{}, \ce{}
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\(?:text|mathrm|mathbf|mathit|ce)\{([^{}]*)\}/g, '$1')
  }
  s = s.replace(/\\bar\s*\{?([A-Za-z])\}?/g, '$1̄')
  s = s.replace(/\\vec\s*\{?([A-Za-z])\}?/g, '$1⃗')
  s = s.replace(/\^\{\\circ\}/g, '°')
  s = s.replace(/\\(?:left|right|quad|qquad)\b/g, '')
  s = s.replace(/\\([A-Za-z]+)\b/g, (full, cmd: string) => (cmd in PLAIN_CMD_MAP ? PLAIN_CMD_MAP[cmd] : full))
  s = s.replace(/([Δδ])\s+([A-Za-z])/g, '$1$2')
  s = s.replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, a: string, b: string) => {
    const cleanA = a.trim()
    const cleanB = b.trim()
    return cleanA.length <= 4 && cleanB.length <= 4 ? `${cleanA}/${cleanB}` : `(${cleanA})/(${cleanB})`
  })
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
  s = s.replace(/\^\{([^{}]+)\}/g, (_, exp: string) =>
    [...exp].every((ch) => ch in PLAIN_SUP) ? [...exp].map((ch) => PLAIN_SUP[ch]).join('') : `^(${exp})`,
  )
  s = s.replace(/\^([0-9xn+-])/g, (_, ch: string) => PLAIN_SUP[ch] ?? `^${ch}`)
  s = s.replace(/_\{([^{}]+)\}/g, (_, sub: string) =>
    [...sub].every((ch) => ch in PLAIN_SUB) ? [...sub].map((ch) => PLAIN_SUB[ch]).join('') : sub,
  )
  s = s.replace(/_([0-9+-])/g, (_, ch: string) => PLAIN_SUB[ch] ?? `_${ch}`)
  s = s.replace(/[{}]/g, '').replace(/\s*·\s*/g, '·').replace(/\s{2,}/g, ' ').trim()
  return s
}

function preprocessMathText(raw: string): string {
  if (!raw) return ''
  // Normalize double-escaped delimiters `\\( ... \\)` and `\\[ ... \\]`
  const normalizedDelims = raw
    .replace(/\\\\\(/g, '\\(')
    .replace(/\\\\\)/g, '\\)')
    .replace(/\\\\\[/g, '\\[')
    .replace(/\\\\\]/g, '\\]')

  // Only inspect segments outside existing delimited math spans
  const existingMath =
    /(\\\$|\$\$(?:\\[\s\S]|[^\\$]|\$(?!\$))+?\$\$|\$(?:\\[\s\S]|[^\\$\n])+?\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))/g
  let out = ''
  let pos = 0
  for (const m of normalizedDelims.matchAll(existingMath)) {
    const i = m.index!
    if (pos < i) out += autoWrapPlainSegment(normalizedDelims.slice(pos, i))
    out += m[0]
    pos = i + m[0].length
  }
  if (pos < normalizedDelims.length) {
    out += autoWrapPlainSegment(normalizedDelims.slice(pos))
  }
  return out
}

// Keep the surrounding prose in React text nodes. Only KaTeX output goes into HTML.
function formula(source: string, displayMode: boolean, key: number, incomplete = false) {
  const cleaned = normalizeLatexSource(source)
  try {
    const html = katex.renderToString(cleaned, {
      displayMode,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxSize: 20,
      maxExpand: 1000,
    })
    return (
      <span
        key={key}
        className={displayMode ? 'math-display' : 'math-inline'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    )
  } catch {
    if (!incomplete) {
      try {
        const html = katex.renderToString(cleaned, {
          displayMode,
          throwOnError: false,
          trust: false,
          strict: 'ignore',
          maxSize: 20,
          maxExpand: 1000,
        })
        return (
          <span
            key={key}
            className={displayMode ? 'math-display' : 'math-inline'}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        )
      } catch {
        // Fall through to compact error indicator
      }
    }
  }
  return (
    <span key={key} className="text-[var(--rose)]">
      {incomplete ? '…' : '（公式格式有误）'}
    </span>
  )
}

function renderText(rawText: string, allowStrong = true) {
  const text = allowStrong ? preprocessMathText(rawText) : rawText
  const content: ReactNode[] = []
  // Longer delimiters come first. Match escaped characters inside math as pairs.
  const tokens =
    /\\\$|\$\$((?:\\[\s\S]|[^\\$]|\$(?!\$))+?)\$\$|\$((?:\\[\s\S]|[^\\$\n])+?)\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\*\*([\s\S]+?)\*\*/g
  let position = 0
  for (const match of text.matchAll(tokens)) {
    const index = match.index!
    if (position < index) content.push(text.slice(position, index))
    const [raw, display, inline, brackets, parentheses, bold] = match
    if (bold !== undefined) {
      content.push(allowStrong ? <strong key={index}>{renderText(bold, false)}</strong> : bold)
    } else if (raw === '\\$') {
      content.push('$')
    } else {
      content.push(
        formula(
          display ?? inline ?? brackets ?? parentheses,
          display !== undefined || brackets !== undefined,
          index,
        ),
      )
    }
    position = index + raw.length
  }
  if (position < text.length) {
    // Server-generated summaries may end part-way through a formula.
    const tail = text.slice(position)
    const open = tail.search(/\$|\\[([]/)
    if (open < 0) content.push(tail)
    else {
      content.push(tail.slice(0, open))
      const rest = tail.slice(open).replace(/^(\$\$?|\\[([])/, '')
      if (rest.trim() && !/[\\{]$/.test(rest) && !rest.includes('\n') && !/[。！？]/.test(rest))
        content.push(formula(rest, false, position, true))
      else content.push('…')
    }
  }
  return content
}

export const MathText = memo(function MathText({
  text,
  className = '',
}: {
  text: string
  className?: string
}) {
  return <span className={'math-text ' + className}>{renderText(text ?? '')}</span>
})
