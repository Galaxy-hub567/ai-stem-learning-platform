import { createPortal } from 'react-dom'
import { renderMarkdownBlocks } from '../MarkdownMath'

export function DiagnosisReport({ markdown }: { markdown: string }) {
  const content = renderMarkdownBlocks(markdown)
  // A modal dialog lives in the top layer, where Chromium cannot paginate its scroll area.
  return (
    <>
      <article className="diagnosis markdown-body">{content}</article>
      {createPortal(<article className="diagnosis diagnosis-print markdown-body">{content}</article>, document.body)}
    </>
  )
}
