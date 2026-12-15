import { createPortal } from 'react-dom'
import { MathText } from '../MathText'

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

function reportContent(markdown: string) {
  const lines = markdown.split(/\r?\n/).map((line) => line.trimEnd())
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line) continue
    if (line.startsWith('|') && /^\|[- |:]+\|$/.test(lines[i + 1])) {
      const header = tableCells(line)
      const rows = []
      i++ // Skip the Markdown alignment row.
      while (lines[i + 1]?.startsWith('|')) rows.push(tableCells(lines[++i]))
      blocks.push(
        <table key={i}>
          <thead>
            <tr>
              {header.map((cell, j) => (
                <th key={j} scope="col"><MathText text={cell} /></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, j) => (
              <tr key={j}>
                {row.map((cell, k) => (
                  <td key={k}><MathText text={cell} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      )
      continue
    }
    const heading = line.match(/^(#{1,3})\s+/)
    const Tag = heading ? (['h1', 'h2', 'h3'] as const)[heading[1].length - 1] : 'p'
    const text = line
      .slice(heading?.[0].length ?? 0)
      .replace(/^\s*-\s+/, '')
      .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    blocks.push(
      <Tag key={i} className={/^\s+-\s+/.test(line) ? 'pl-4 muted' : undefined}>
        <MathText text={text} />
      </Tag>,
    )
  }
  return blocks
}

export function DiagnosisReport({ markdown }: { markdown: string }) {
  const content = reportContent(markdown)
  // A modal dialog lives in the top layer, where Chromium cannot paginate its scroll area.
  return (
    <>
      <article className="diagnosis">{content}</article>
      {createPortal(<article className="diagnosis diagnosis-print">{content}</article>, document.body)}
    </>
  )
}
