import { memo, type ReactNode } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import './math.css'

// Keep the surrounding prose in React text nodes. Only KaTeX output goes into HTML.
function formula(source: string, displayMode: boolean, key: number, incomplete = false) {
  try {
    const html = katex.renderToString(source.trim(), {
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
    // Partially typed expressions must not break the rest of a question.
  }
  return (
    <span key={key} className="text-[var(--rose)]">
      {incomplete ? '…' : '（公式格式有误）'}
    </span>
  )
}

function renderText(text: string, allowStrong = true) {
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
