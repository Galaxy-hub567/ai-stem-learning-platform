import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Square } from 'lucide-react'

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
  const thoughtRef = useRef<HTMLPreElement>(null)

  useEffect(() => {
    if (log.running) setOpen(true)
  }, [log.running])

  useEffect(() => {
    if (thoughtRef.current) {
      thoughtRef.current.scrollTop = thoughtRef.current.scrollHeight
    }
  }, [log.thoughtText])

  const latestStep = log.steps[log.steps.length - 1]
  const heading = log.running
    ? `${latestStep?.label || '正在深度思考与分析…'} · ${log.elapsedSec.toFixed(1)}s`
    : `已思考 ${log.elapsedSec.toFixed(1)}s · 共 ${log.steps.length} 个执行阶段`

  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/75 overflow-hidden text-xs">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          className="flex items-center gap-2 min-w-0 text-left font-medium text-[var(--ink)] hover:opacity-85"
          onClick={() => setOpen((v) => !v)}
        >
          {log.running ? (
            <Loader2 size={14} className="text-[var(--blue)] animate-spin shrink-0" />
          ) : (
            <CheckCircle2 size={14} className="text-[var(--teal)] shrink-0" />
          )}
          <span className="truncate">{heading}</span>
          {open ? <ChevronDown size={13} className="opacity-60 shrink-0" /> : <ChevronRight size={13} className="opacity-60 shrink-0" />}
        </button>

        {log.running && onStop && (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 border border-rose-500/30 font-medium shrink-0 transition"
            title="立即停止当前思考与生成"
          >
            <Square size={10} fill="currentColor" />
            停止生成
          </button>
        )}
      </div>

      {open && (
        <div className="px-3.5 pb-3 pt-1 border-t border-[var(--line)]/70 space-y-2">
          {log.steps.length > 0 && (
            <ol className="space-y-1.5">
              {log.steps.map((st, idx) => {
                const isLast = idx === log.steps.length - 1 && log.running
                return (
                  <li key={idx} className="flex items-start gap-2 leading-5">
                    {isLast ? (
                      <span className="mt-1.5 w-2 h-2 rounded-full bg-[var(--blue)] animate-pulse shrink-0" />
                    ) : (
                      <CheckCircle2 size={12} className="mt-1 text-[var(--teal)] shrink-0" />
                    )}
                    <span className={isLast ? 'text-[var(--ink)] font-medium flex-1' : 'text-[var(--secondary)] flex-1'}>
                      {st.label}
                    </span>
                    {typeof st.elapsed_s === 'number' && (
                      <span className="muted tabular-nums shrink-0">{st.elapsed_s.toFixed(1)}s</span>
                    )}
                  </li>
                )
              })}
            </ol>
          )}

          {log.thoughtText.trim() && (
            <pre
              ref={thoughtRef}
              className="m-0 p-2.5 rounded-lg bg-[var(--surface)]/90 border border-[var(--line)] text-[11.5px] leading-5 text-[var(--secondary)] whitespace-pre-wrap font-sans max-h-48 overflow-y-auto"
            >
              {log.thoughtText.trim()}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}
