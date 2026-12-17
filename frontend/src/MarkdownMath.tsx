import { memo } from 'react'
import { MathText } from './MathText'

// Consume escaped characters and complete formulas before looking for cell boundaries.
function tableCells(line: string) {
  const row = line.trim().replace(/^\||\|$/g, '')
  const tokens = /\$\$(?:\\.|[^\\])*?\$\$|\$(?:\\.|[^\\$])+\$|\\\(.+?\\\)|\\\[.+?\\\]|\\.|\|/g
  const cells: string[] = []
  let start = 0
  for (const match of row.matchAll(tokens)) {
    if (match[0] !== '|') continue
    cells.push(row.slice(start, match.index).trim())
    start = match.index + 1
  }
  cells.push(row.slice(start).trim())
  return cells
}

function unwrapOuterMarkdownFence(raw: string): string {
  const match = raw.match(
    /^\s*\x60{3}(?:markdown|md)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\x60{3}\s*$/i,
  )
  if (!match) return raw
  const inner = match[1]
  let inInnerFence = false
  for (const ln of inner.split(/\r?\n/)) {
    if (!inInnerFence) {
      if (/^[ \t]*\x60{3}[a-zA-Z0-9_+#.-]+[ \t]*$/.test(ln)) {
        inInnerFence = true
      } else if (/^[ \t]*\x60{3}[ \t]*$/.test(ln)) {
        return raw
      }
    } else if (/^[ \t]*\x60{3}[ \t]*$/.test(ln)) {
      inInnerFence = false
    }
  }
  return inInnerFence ? raw : inner
}

export function renderMarkdownBlocks(markdown: string) {
  const lines = unwrapOuterMarkdownFence(markdown)
    .replace(/\\\\\[/g, '\\[')
    .replace(/\\\\\]/g, '\\]')
    .replace(/\\\\\(/g, '\\(')
    .replace(/\\\\\)/g, '\\)')
    .replace(/^[ \t]*(?:- +)?(?=\|)/gm, '')
    .replace(
      /^[ \t]*\x60{3}(?:math|latex)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\x60{3}[ \t]*$/gim,
      (_, tex: string) => '$$\n' + tex + '\n$$',
    )
    .replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, (block) => block.replace(/\r?\n/g, ' '))
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    const fenceOpen = line.match(/^[ \t]*\x60{3}([a-zA-Z0-9_+#.-]*)[ \t]*$/)
    if (fenceOpen) {
      const lang = fenceOpen[1] || ''
      const codeLines: string[] = []
      const startIdx = i
      i++
      while (i < lines.length && !/^[ \t]*\x60{3}[ \t]*$/.test(lines[i])) {
        codeLines.push(lines[i])
        i++
      }
      blocks.push(
        <pre
          key={startIdx}
          className="my-3 overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-4 py-3 font-mono text-caption leading-6 text-[var(--ink)]"
        >
          {lang && (
            <div className="mb-1.5 text-caption uppercase tracking-wider text-[var(--muted)]">{lang}</div>
          )}
          <code>{codeLines.join('\n')}</code>
        </pre>,
      )
      continue
    }
    if (line.includes('|') && lines[i + 1] && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?$/.test(lines[i + 1])) {
      const header = tableCells(line)
      const rows = []
      i++ // Skip the Markdown alignment row.
      while (lines[i + 1]?.includes('|') && (!line.startsWith('|') || lines[i + 1].startsWith('|')))
        rows.push(tableCells(lines[++i]))
      blocks.push(
        <div key={i} className="math-table overflow-x-auto my-3">
          <table>
            <thead>
              <tr>
                {header.map((cell, j) => (
                  <th key={j} scope="col">
                    <MathText text={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, j) => (
                <tr key={j}>
                  {row.map((cell, k) => (
                    <td key={k}>
                      <span className="cell-heading" aria-hidden="true">
                        <MathText text={header[k] ?? ''} />
                      </span>
                      <MathText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    if (line.startsWith('> ')) {
      blocks.push(
        <blockquote key={i}>
          <MathText text={line.slice(2)} />
        </blockquote>,
      )
      continue
    }
    const heading = line.match(/^(#{1,6})\s+/)
    if (heading) {
      const level = Math.min(heading[1].length, 3)
      const Tag = (['h1', 'h2', 'h3'] as const)[level - 1]
      const text = line.slice(heading[0].length)
      blocks.push(
        <Tag key={i}>
          <MathText text={text} />
        </Tag>,
      )
      continue
    }
    const isBullet = /^\s*[-*•]\s+/.test(line)
    const isIndentedBullet = /^\s+[-*•]\s+/.test(line)
    const text = line.replace(/^\s*[-*•]\s+/, '').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    blocks.push(
      <p
        key={i}
        className={
          isIndentedBullet
            ? 'pl-5 muted'
            : isBullet
              ? 'pl-3 relative before:content-["•"] before:absolute before:left-0 before:text-muted'
              : undefined
        }
      >
        <MathText text={text} />
      </p>,
    )
  }
  return blocks
}

// Withhold an open formula or table row until the next SSE packet completes it.
export function stableMarkdown(text: string) {
  let start = -1,
    close = ''
  for (const m of text.matchAll(/\\\$|\$\$?|\\[()[\]]|\*\*/g)) {
    const mark = m[0]
    if (mark === '\\$') continue
    if (close) {
      if (mark === close) {
        close = ''
        start = -1
      }
    } else if (mark !== '\\)' && mark !== '\\]') {
      start = m.index
      close = mark === '\\(' ? '\\)' : mark === '\\[' ? '\\]' : mark
    }
  }
  const ready = start < 0 ? text : text.slice(0, start)
  const fence = ready.lastIndexOf('\x60\x60\x60')
  if (
    fence >= 0 &&
    (ready.match(/\x60{3}/g)?.length ?? 0) % 2 &&
    /^\x60{3}(?:math|latex)?\s*$/i.test(ready.slice(fence).split('\n')[0])
  )
    return ready.slice(0, fence)
  return ready
    .replace(/(?:^|\n)[ \t]*\|[^\n]*$/, '')
    .replace(/(?:^|\n)[ \t]*\|[^\n]*\n?$/, '')
    .replace(/[\\*]$/, '')
}

export const MarkdownMath = memo(function MarkdownMath({
  markdown,
  className = '',
  streaming = false,
}: {
  markdown: string
  className?: string
  streaming?: boolean
}) {
  return (
    <div className={'markdown-body ' + className}>
      {renderMarkdownBlocks(streaming ? stableMarkdown(markdown) : markdown)}
    </div>
  )
})
