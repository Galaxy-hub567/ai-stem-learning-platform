import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'

export interface ThinkingStep {
  stage: string
  label: string
  detail?: string
  elapsed_s?: number
}

export interface ThinkingLog {
  steps: ThinkingStep[]
  thoughtText: string
  elapsedSec: number
  running: boolean
}

export default function ThinkingPanel({
  log,
  onStop,
  defaultOpen = true,
}: {
  log: ThinkingLog
  onStop?: () => void
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const thoughtRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (log.running) setOpen(defaultOpen)
  }, [log.running, defaultOpen])

  useEffect(() => {
    if (thoughtRef.current) {
      thoughtRef.current.scrollTop = thoughtRef.current.scrollHeight
    }
  }, [log.thoughtText, open])

  const seconds = log.elapsedSec.toFixed(1)
  const summary = log.thoughtText.trim()

  return (
    <div className="text-[13px] leading-6 text-[var(--secondary)]">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          className="flex items-center gap-2 py-1 tabular-nums hover:text-[var(--ink)]"
          onClick={() => setOpen(v => !v)}
        >
          {log.running ? (
            <Loader2 size={14} strokeWidth={1.6} className="motion-safe:animate-spin" />
          ) : (
            <span className="mx-1 h-1.5 w-1.5 rounded-full bg-current opacity-60" />
          )}
          {log.running ? `正在思考 · ${seconds}s` : `已思考 ${seconds} 秒`}
          <ChevronRight size={13} className={`motion-safe:transition-transform ${open ? 'rotate-90' : ''}`} />
        </button>
        {log.running && onStop && (
          <button type="button" onClick={onStop} className="px-2 py-1 hover:text-[var(--ink)]">
            停止
          </button>
        )}
      </div>
      {open && (log.steps.length > 0 || summary) && (
        <div className="my-1 ml-[6px] space-y-2 border-l-[1.5px] border-[var(--line)] pl-4 [overflow-wrap:anywhere]">
          {log.steps.length > 0 && (
            <ol className="space-y-1">
              {log.steps.map((step, index) => (
                <li key={index} className="flex items-baseline gap-2">
                  <span className={log.running && index === log.steps.length - 1 ? 'text-[var(--ink)]' : ''}>
                    {step.label}
                  </span>
                  {typeof step.elapsed_s === 'number' && (
                    <span className="shrink-0 text-xs tabular-nums text-[var(--muted)]">{step.elapsed_s.toFixed(1)}s</span>
                  )}
                </li>
              ))}
            </ol>
          )}
          {summary && (
            <div ref={thoughtRef} className="max-h-48 overflow-y-auto whitespace-pre-wrap">
              {summary}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
