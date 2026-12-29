import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Loader2 } from 'lucide-react'
import { MathText } from './MathText'

export interface ThinkingStep {
  stage: string
  label: string
  detail?: string
  elapsed_s?: number
  startedAt?: number
  duration_s?: number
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
  const wasRunningRef = useRef(log.running)
  const thoughtRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (log.running) {
      setOpen(defaultOpen)
    } else if (wasRunningRef.current) {
      // Auto-collapse completed trace so the answer or error callout stays focal
      setOpen(false)
    }
    wasRunningRef.current = log.running
  }, [log.running, defaultOpen])

  useEffect(() => {
    const el = thoughtRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    if (nearBottom) {
      el.scrollTop = el.scrollHeight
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
          onClick={() => setOpen((v) => !v)}
        >
          {log.running ? (
            <Loader2 size={14} strokeWidth={1.6} className="motion-safe:animate-spin text-[var(--emerald)]" />
          ) : (
            <span className="mx-1 h-1.5 w-1.5 rounded-full bg-[var(--emerald)] opacity-75" />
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
            <ol className="space-y-1.5">
              {log.steps.map((step, index) => {
                const isActive = log.running && index === log.steps.length - 1
                const stepStart = step.startedAt ?? step.elapsed_s ?? 0
                const liveDur = Math.max(0, log.elapsedSec - stepStart)
                const finalDur =
                  typeof step.duration_s === 'number'
                    ? step.duration_s
                    : typeof step.elapsed_s === 'number' && step.elapsed_s >= 0.1
                      ? step.elapsed_s
                      : null

                return (
                  <li key={`${step.stage}-${index}`} className="flex items-center gap-2">
                    {isActive ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--emerald)] animate-pulse" />
                    ) : (
                      <Check size={12} className="shrink-0 text-[var(--emerald)] opacity-75" />
                    )}
                    <span className={isActive ? 'text-[var(--ink)] font-medium' : ''}>
                      <MathText text={step.label} />
                    </span>
                    {isActive ? (
                      <span className="shrink-0 text-caption tabular-nums text-[var(--emerald)]">
                        {liveDur.toFixed(1)}s
                      </span>
                    ) : finalDur !== null && finalDur >= 0.1 ? (
                      <span className="shrink-0 text-caption tabular-nums text-[var(--muted)]">
                        {finalDur.toFixed(1)}s
                      </span>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          )}
          {summary && (
            <div
              ref={thoughtRef}
              className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[var(--surface-2)]/65 px-3 py-2 text-caption leading-5 text-[var(--muted)]"
            >
              <MathText text={summary} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
