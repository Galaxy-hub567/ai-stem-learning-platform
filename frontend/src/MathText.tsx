import { memo, type ReactNode } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import './math.css'

// Keep the surrounding prose in React text nodes. Only KaTeX output goes into HTML.
function formula(source: string, displayMode: boolean, key: number, showRawError: boolean) {
  try {
    const html = katex.renderToString(source.trim(), {
      displayMode,
      throwOnError: !showRawError,
      trust: false,
      strict: 'ignore',
      maxSize: 20,
      maxExpand: 1000,
      errorColor: 'var(--rose)',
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
      {showRawError ? source : '（请检查公式格式）'}
    </span>
  )
}

function renderText(text: string, showRawError: boolean, allowStrong = true) {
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
      content.push(allowStrong ? <strong key={index}>{renderText(bold, showRawError, false)}</strong> : bold)
    } else if (raw === '\\$') {
      content.push('$')
    } else {
      content.push(
        formula(
          display ?? inline ?? brackets ?? parentheses,
          display !== undefined || brackets !== undefined,
          index,
          showRawError,
        ),
      )
    }
    position = index + raw.length
  }
  if (position < text.length) content.push(text.slice(position))
  return content
}

export const MathText = memo(function MathText({
  text,
  className = '',
  showRawError = false,
}: {
  text: string
  className?: string
  showRawError?: boolean
}) {
  return <span className={'math-text ' + className}>{renderText(text ?? '', showRawError)}</span>
})
