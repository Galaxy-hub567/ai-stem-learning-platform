import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  ChevronDown,
  Code2,
  Download,
  Film,
  Loader2,
  Maximize2,
  Minimize2,
  Share2,
  X,
} from 'lucide-react'
import { api, errorMessage } from './api'
import { MathText } from './MathText'
import { useWorkspace } from './ui'

export interface AgentTraceStep {
  step: string
  status: 'ok' | 'warn' | 'error'
  detail: string
  duration_ms?: number
}

export interface SandboxArtifact {
  skill: 'interactive-sim-builder' | 'explainer-video-director' | string
  title: string
  subject: 'math' | 'physics' | 'chemistry'
  engine_mode: string
  model?: string
  notes?: string
  html: string
  duration?: number
  manim_code?: string
  verified?: boolean
  trace?: AgentTraceStep[]
}

/** Inject strict offline CSP so arbitrary generated HTML cannot exfiltrate data or load external scripts. */
function hardenSandboxHtml(rawHtml: string): string {
  const cspMeta =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src \'none\';">'
  const html = rawHtml || ''
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) return html
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${cspMeta}`)
  }
  return `<!doctype html><html><head><meta charset="utf-8">${cspMeta}</head><body>${html}</body></html>`
}

function cleanText(text: string): string {
  return text.replace(/\bPOE-?T\b\s*[:：·\-—]?\s*/gi, '').trim()
}

export default function SandboxArtifactFrame({
  artifact: initialArtifact,
  problemText,
  allowRefine = true,
  onClose,
  onShare,
  onArtifactChange,
  bare = false,
  embedded = false,
}: {
  artifact: SandboxArtifact
  problemText?: string
  allowRefine?: boolean
  onClose?: () => void
  onShare?: () => void | Promise<void>
  onArtifactChange?: (next: SandboxArtifact) => void
  bare?: boolean
  embedded?: boolean
}) {
  const { notify } = useWorkspace()
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const recordAckTimerRef = useRef<number | null>(null)
  const recordTimeoutRef = useRef<number | null>(null)
  const isFrameless = bare || embedded
  const [artifact, setArtifact] = useState<SandboxArtifact>(initialArtifact)
  const [height, setHeight] = useState(isFrameless ? 440 : 500)
  const [expanded, setExpanded] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [showCode, setShowCode] = useState(false)
  const [recording, setRecording] = useState(false)
  const [refineText, setRefineText] = useState('')
  const [refining, setRefining] = useState(false)

  const hardenedHtml = useMemo(() => hardenSandboxHtml(artifact.html), [artifact.html])
  const browserSupportsRecording =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  const hasRecordBridge = /zhixu:record_video|__zhixuBridgeReady/.test(artifact.html || '')
  const canRecordVideo = browserSupportsRecording && hasRecordBridge

  const clearRecordTimers = useCallback(() => {
    if (recordAckTimerRef.current !== null) {
      window.clearTimeout(recordAckTimerRef.current)
      recordAckTimerRef.current = null
    }
    if (recordTimeoutRef.current !== null) {
      window.clearTimeout(recordTimeoutRef.current)
      recordTimeoutRef.current = null
    }
  }, [])

  useEffect(() => {
    setArtifact(initialArtifact)
  }, [initialArtifact])

  useEffect(() => {
    clearRecordTimers()
    setRecording(false)
    return () => {
      clearRecordTimers()
    }
  }, [artifact.html, clearRecordTimers])

  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return
      if (!ev.data || typeof ev.data !== 'object') return
      const msg = ev.data as Record<string, unknown>
      if (msg.type === 'zhixu:resize' && typeof msg.height === 'number') {
        const minH = isFrameless ? 340 : 400
        const maxH = isFrameless ? 560 : 780
        setHeight(Math.max(minH, Math.min(maxH, Math.round(msg.height + 8))))
      } else if (msg.type === 'zhixu:record_started') {
        if (recordAckTimerRef.current !== null) {
          window.clearTimeout(recordAckTimerRef.current)
          recordAckTimerRef.current = null
        }
      } else if (msg.type === 'zhixu:record_done' && typeof msg.dataUrl === 'string') {
        clearRecordTimers()
        setRecording(false)
        const a = document.createElement('a')
        a.href = msg.dataUrl
        a.download = `${(artifact.title || 'orrery-demo').replace(/[^\w\u4e00-\u9fff-]+/g, '_')}.webm`
        document.body.appendChild(a)
        a.click()
        a.remove()
        notify('WebM 讲解视频已录制并开始下载')
      } else if (msg.type === 'zhixu:record_error') {
        clearRecordTimers()
        setRecording(false)
        notify(String(msg.error || '视频录制失败'), 'error')
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [artifact.title, clearRecordTimers, isFrameless, notify])

  function triggerRecordVideo() {
    if (recording || !iframeRef.current?.contentWindow) return
    if (!browserSupportsRecording) {
      notify('当前浏览器不支持 WebM 画布视频录制', 'error')
      return
    }
    if (!hasRecordBridge) {
      notify('当前演示模型未提供画布录制支持，可改为导出源码', 'error')
      return
    }
    clearRecordTimers()
    setRecording(true)
    const duration = Math.max(5, Math.min(18, artifact.duration || 9))
    notify(`正在实时录制 ${duration} 秒 WebM 视频，请稍候…`)
    iframeRef.current.contentWindow.postMessage({ type: 'zhixu:record_video', duration }, '*')

    recordAckTimerRef.current = window.setTimeout(() => {
      clearRecordTimers()
      setRecording(false)
      notify('当前演示未响应录制请求，请确认画布已加载或改为导出源码', 'error')
    }, 3000)

    recordTimeoutRef.current = window.setTimeout(() => {
      clearRecordTimers()
      setRecording(false)
      notify('视频录制超时，请重试或导出源码查看', 'error')
    }, (duration + 12) * 1000)
  }

  function downloadSourceFile() {
    const isPy = Boolean(artifact.manim_code)
    const content = isPy ? artifact.manim_code! : artifact.html
    const safeName = (artifact.title || 'orrery-artifact').replace(/[^\w\u4e00-\u9fff-]+/g, '_')
    const filename = isPy ? `${safeName}.py` : `${safeName}.html`
    const blob = new Blob([content], {
      type: isPy ? 'text/x-python;charset=utf-8' : 'text/html;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    notify('已开始下载源码文件')
  }

  async function submitRefine(e: React.FormEvent) {
    e.preventDefault()
    const fb = refineText.trim()
    if (!fb || refining) return
    setRefining(true)
    try {
      const { data } = await api.post<SandboxArtifact>(
        '/api/skills/sim/generate',
        {
          problem_text: problemText || artifact.title,
          subject: artifact.subject || 'physics',
          chapter_title: artifact.title,
          feedback: fb,
          previous_html: artifact.html,
        },
        { timeout: 180000 },
      )
      setArtifact(data)
      onArtifactChange?.(data)
      setShowCode(false)
      setRefineText('')
      notify('已根据你的建议更新实验模型')
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setRefining(false)
    }
  }

  const isVideo = artifact.skill === 'explainer-video-director'
  const engineLabel =
    artifact.engine_mode === 'inline_artifact' || artifact.engine_mode === 'llm_synthesized'
      ? '实时交互仿真模型'
      : artifact.engine_mode === 'llm_director'
        ? '动态讲解模型'
        : artifact.engine_mode === 'math_expr_compiler'
          ? '数学表达式交互模型'
          : artifact.engine_mode === 'parametric_engine'
            ? '参数化科学仿真模型'
            : '动态演示模型'

  const hasCode = Boolean(artifact.manim_code || artifact.html)
  const codeVisible = showCode && hasCode
  const stageHeight = isFrameless ? Math.min(height, 540) : height
  const cleanNotes = artifact.notes ? cleanText(artifact.notes) : ''
  const action =
    'inline-flex items-center gap-1 rounded-md px-2 py-1 text-caption text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--ink)] disabled:opacity-45'

  return (
    <div
      className={`flex min-w-0 flex-col overflow-hidden text-caption text-[var(--ink-2)] ${
        expanded
          ? 'fixed inset-0 z-[90] overflow-y-auto bg-[var(--bg)] p-3'
          : isFrameless
            ? 'bg-transparent'
            : 'mt-3 rounded-xl border border-[var(--line)] bg-[var(--surface)]'
      }`}
    >
      {/* Copperplate Stage Plate */}
      <div
        className={
          isFrameless && !expanded
            ? 'flex min-w-0 flex-col overflow-hidden rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)]'
            : 'flex min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-md)] bg-[var(--surface)]'
        }
      >
        <header className="flex min-h-[34px] shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--line)] bg-[color-mix(in_srgb,var(--surface-2)_46%,var(--surface))] px-2.5 py-1">
          {!isFrameless ? (
            <h3
              className="min-w-0 flex-[1_1_9rem] truncate pl-1 font-serif text-sm font-semibold text-[var(--ink)]"
              title={artifact.title}
            >
              <MathText text={artifact.title} />
            </h3>
          ) : (
            <span className="truncate pl-0.5 text-caption font-medium text-[var(--muted)]">
              {engineLabel}
              {artifact.verified ? ' · 已校验' : ''}
            </span>
          )}

          <div className="ml-auto flex items-center gap-0.5">
            {!isFrameless && onShare && (
              <button
                type="button"
                className={action}
                onClick={() => void onShare()}
                title="复制私密分享链接"
                aria-label="复制私密分享链接"
              >
                <Share2 size={13} />
                <span>分享</span>
              </button>
            )}
            <button
              type="button"
              className={action}
              disabled={recording || refining || !canRecordVideo}
              onClick={triggerRecordVideo}
              title={
                !browserSupportsRecording
                  ? '当前浏览器不支持 WebM 视频录制'
                  : !hasRecordBridge
                    ? '当前演示不支持画布视频录制'
                    : '录制并下载 WebM 演示视频'
              }
            >
              <Film size={13} />
              <span>{recording ? '录制中…' : '导出视频'}</span>
            </button>
            {hasCode && (
              <button
                type="button"
                className={action}
                onClick={downloadSourceFile}
                title="导出当前实验源码"
              >
                <Download size={13} />
                <span>导出源码</span>
              </button>
            )}
            <button
              type="button"
              className={action}
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? '退出全屏' : '全屏查看'}
            >
              {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              <span>{expanded ? '退出全屏' : '全屏'}</span>
            </button>
            {!isFrameless && onClose && (
              <button type="button" className={action} aria-label="关闭实验" onClick={onClose}>
                <X size={15} />
              </button>
            )}
          </div>
        </header>

        <div
          className={expanded ? 'min-h-48 flex-1' : ''}
          style={{ height: expanded ? undefined : stageHeight }}
        >
          <iframe
            ref={iframeRef}
            title={artifact.title}
            className={codeVisible ? 'hidden' : 'block h-full w-full border-0'}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={hardenedHtml}
          />
          {codeVisible && (
            <div className="flex h-full flex-col bg-[var(--surface)]">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-3 py-1.5">
                <span className="truncate font-mono text-caption text-[var(--muted)]">
                  实验源码预览
                </span>
                <div className="flex items-center gap-1">
                  <button type="button" className={action} onClick={downloadSourceFile}>
                    <Download size={13} />
                    <span>下载文件</span>
                  </button>
                  <button type="button" className={action} onClick={() => setShowCode(false)}>
                    <span>返回演示</span>
                  </button>
                </div>
              </div>
              <pre className="flex-1 overflow-auto px-3.5 py-2.5 font-mono text-caption leading-5 text-[var(--ink)]">
                <code>{artifact.manim_code || artifact.html}</code>
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Calm Footer: Refine Input + Unobtrusive Model Notes / Source Preview */}
      <footer className="shrink-0 pt-2">
        {allowRefine && !isVideo && (
          <form
            onSubmit={submitRefine}
            className="mb-1.5 flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] py-1.5 pl-3.5 pr-1.5 text-sm text-[var(--ink)] focus-within:border-[var(--indigo)]"
          >
            <input
              aria-label="微调实验模型"
              className="min-w-0 flex-1 border-0 bg-transparent py-0.5 text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
              disabled={refining}
              value={refineText}
              onChange={(e) => setRefineText(e.target.value)}
              placeholder={refining ? '正在更新实验模型…' : '想怎么调整？例如：增加一条动能曲线'}
            />
            <button
              type="submit"
              aria-label={refining ? '正在更新实验模型' : '发送修改建议'}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--indigo)] text-[var(--on-indigo)] enabled:hover:brightness-95 disabled:opacity-45"
              disabled={recording || refining || refineText.trim().length < 2}
            >
              {refining ? (
                <Loader2 size={14} className="motion-safe:animate-spin" />
              ) : (
                <ArrowUp size={15} />
              )}
            </button>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <button
            type="button"
            className={action}
            aria-expanded={showNotes}
            onClick={() => setShowNotes((v) => !v)}
          >
            <span>模型说明</span>
            <ChevronDown size={12} className={showNotes ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </button>

          {hasCode && (
            <button
              type="button"
              className={action}
              aria-pressed={codeVisible}
              onClick={() => setShowCode((v) => !v)}
              title="查看或隐藏实验源码"
            >
              <Code2 size={12} />
              <span>{codeVisible ? '返回演示' : '查看源码'}</span>
            </button>
          )}
        </div>

        {showNotes && (
          <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-caption leading-5 text-[var(--ink-2)] [overflow-wrap:anywhere]">
            <p className="m-0 font-medium text-[var(--ink)]">
              {engineLabel}
              {artifact.verified != null && (artifact.verified ? ' · 校验通过' : ' · 校验未通过')}
            </p>
            {cleanNotes && (
              <p className="m-0">
                <MathText text={cleanNotes} />
              </p>
            )}
            {artifact.trace && artifact.trace.length > 0 && (
              <ol className="m-0 list-none space-y-0.5 pl-0 text-[var(--muted)]">
                {artifact.trace.map((step, index) => (
                  <li key={index}>
                    {{ ok: '通过', warn: '提醒', error: '错误' }[step.status]} · {cleanText(step.step)}　
                    <MathText text={cleanText(step.detail)} />
                    {typeof step.duration_ms === 'number' && (
                      <span className="ml-1.5 tabular-nums">{step.duration_ms} ms</span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </footer>
    </div>
  )
}
