import { MathText } from './MathText'

// Consume escaped characters and complete formulas before looking for cell boundaries.
function tableCells(line: string) {
  const row = line.slice(1, -1)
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

export function renderMarkdownBlocks(markdown: string) {
  const lines = markdown.split(/\r?\n/).map((line) => line.trimEnd())
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    if (line.startsWith('|') && lines[i + 1] && /^\|[- |:]+\|$/.test(lines[i + 1])) {
      const header = tableCells(line)
      const rows = []
      i++ // Skip the Markdown alignment row.
      while (lines[i + 1]?.startsWith('|')) rows.push(tableCells(lines[++i]))
      blocks.push(
        <div key={i} className="overflow-x-auto my-3">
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
    if (line.trim() === '$$' || line.trim() === '\\[') {
      const end = line.trim() === '$$' ? '$$' : '\\]'
      const j = lines.findIndex((l, n) => n > i && l.trim() === end)
      if (j > i) {
        blocks.push(
          <p key={i}>
            <MathText text={lines.slice(i, j + 1).join('\n')} />
          </p>,
        )
        i = j
        continue
      }
    }
    if (line.startsWith('> ')) {
      blocks.push(
        <blockquote key={i}>
          <MathText text={line.slice(2)} />
        </blockquote>,
      )
      continue
    }
    const heading = line.match(/^(#{1,4})\s+/)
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

export function MarkdownMath({ markdown, className = '' }: { markdown: string; className?: string }) {
  return <div className={'markdown-body ' + className}>{renderMarkdownBlocks(markdown)}</div>
}
