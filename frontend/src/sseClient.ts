import { getActiveBaseUrl, identityHeaders } from './api'

export interface SSECallbacks {
  onEvent: (event: string, data: Record<string, unknown>) => void
  signal?: AbortSignal
}

/**
 * Clean POST-based SSE consumer with auth headers and instant AbortController cancellation.
 */
export async function postSSE(
  path: string,
  body: Record<string, unknown>,
  { onEvent, signal }: SSECallbacks,
): Promise<void> {
  const base = getActiveBaseUrl()
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...identityHeaders(undefined, base),
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    let msg = `请求失败（HTTP ${res.status}）`
    try {
      const j = await res.json()
      if (j && typeof j.detail === 'string') msg = j.detail
    } catch {
      /* keep status message */
    }
    throw new Error(msg)
  }

  if (!res.body) throw new Error('浏览器未返回流式响应体')
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  const flushChunk = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/)
    let eventName = 'message'
    const dataLines: string[] = []
    for (const ln of lines) {
      if (ln.startsWith('event:')) eventName = ln.slice(6).trim()
      else if (ln.startsWith('data:')) dataLines.push(ln.slice(5).trim())
    }
    if (!dataLines.length) return
    const payloadStr = dataLines.join('\n')
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(payloadStr) as Record<string, unknown>
    } catch {
      parsed = { raw: payloadStr }
    }
    onEvent(eventName, parsed)
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let sep = buffer.indexOf('\n\n')
    while (sep !== -1) {
      const block = buffer.slice(0, sep).trim()
      buffer = buffer.slice(sep + 2)
      if (block) flushChunk(block)
      sep = buffer.indexOf('\n\n')
    }
  }
  if (buffer.trim()) flushChunk(buffer.trim())
}
