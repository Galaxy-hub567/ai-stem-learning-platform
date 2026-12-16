import { errorMessage, getActiveBaseUrl, identityHeaders } from './api'
import type { TextbookExplainRequest } from './types'

export async function streamLecture(
  id: number,
  body: TextbookExplainRequest,
  signal: AbortSignal,
  onText: (text: string, mode: string) => void,
) {
  const base = getActiveBaseUrl()
  const result = await fetch(base + '/api/textbooks/' + id + '/explain-stream', {
    method: 'POST',
    signal,
    headers: {
      ...identityHeaders(undefined, base),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
  })
  if (!result.ok) throw new Error(errorMessage(await result.json().catch(() => null)))
  if (!result.body) throw new Error('浏览器没有返回讲解数据，请重新开始。')
  return readLecture(result.body, onText)
}

export async function readLecture(
  stream: ReadableStream<Uint8Array>,
  onText: (text: string, mode: string) => void,
) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += value ?? ''
      const lines = buffer.split(/\r?\n/)
      buffer = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const evt = JSON.parse(line.slice(5))
        if (evt.error) throw new Error(evt.error)
        if (evt.delta) onText(evt.delta, evt.mode)
        if (evt.done) return
      }
      if (done) throw new Error('讲解连接中断，请重试。')
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
