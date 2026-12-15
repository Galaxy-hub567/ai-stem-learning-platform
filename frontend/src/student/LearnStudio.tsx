import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Film,
  HelpCircle,
  ImagePlus,
  MoreHorizontal,
  Orbit,
  Plus,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { getDroppedImageFile, getPastedImageFile, readImageFileAsDataUrl } from '../imagePaste'
import { postSSE } from '../sseClient'
import ThinkingPanel, { type ThinkingLog, type ThinkingStep } from '../ThinkingPanel'
import { MarkdownMath } from '../MarkdownMath'
import ModelSwitcher from '../ModelSwitcher'
import DynamicSimPlayer, { type DynamicVisualResult } from '../DynamicSimPlayer'
import SandboxArtifactFrame, { type SandboxArtifact } from '../SandboxArtifactFrame'
import { ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'
import './learn.css'

type Subject = 'math' | 'physics' | 'chemistry'

interface PlanNode {
  id: string
  title: string
  status: 'upcoming' | 'current' | 'mastered'
}

interface QuizWidget {
  kind: 'quiz'
  role: 'probe' | 'predict' | 'check'
  node_id: string
  question: string
  options: { id: string; label: string }[]
  correct_id: string
  explanation: string
  allow_dont_know?: boolean
  answered?: {
    choice_id: string
    thinking?: string
    is_correct: boolean
    is_dont_know?: boolean
  }
}

interface ExplainWidget {
  kind: 'explain'
  role: 'recall' | 'explain'
  node_id: string
  prompt: string
  committed_answer: string
  answered?: {
    text: string
    verdict: string
  }
}

interface DemoWidget {
  kind: 'demo'
  title: string
  brief: string
  visual: DynamicVisualResult
}

interface SandboxDemoWidget {
  kind: 'sandbox_demo' | 'sandbox_video'
  skill: string
  title: string
  brief?: string
  artifact: SandboxArtifact
}

interface UserImageWidget {
  kind: 'user_image'
  image_data_url: string
}

interface LearningTurnOut {
  id: number
  role: 'user' | 'assistant' | 'demo_artifact'
  phase: string
  content_md: string
  widget: QuizWidget | ExplainWidget | DemoWidget | SandboxDemoWidget | UserImageWidget | null
  mode: string
  created_at: string
}

interface SessionDetail {
  id: number
  title: string
  subject: Subject
  mode: string
  phase: 'probing' | 'planning' | 'teaching' | 'completed'
  textbook_id: number | null
  chapter_index: number | null
  plan: { nodes: PlanNode[]; edges: { from: string; to: string }[] }
  current_node_id: string
  extracted_at: string | null
  turns?: LearningTurnOut[]
  updated_at: string
}

const subCn: Record<Subject, string> = { math: '数学', physics: '物理', chemistry: '化学' }

const quickTopics: { subject: Subject; label: string; prompt: string }[] = [
  { subject: 'physics', label: '带电粒子组合场偏转', prompt: '带电粒子以初速度 v0=5m/s 垂直进入匀强电场 E=2N/C 再进入匀强磁场 B=1.2T 的组合场运动' },
  { subject: 'physics', label: '电磁感应光滑双杆', prompt: '光滑平行导轨上双导体棒切割磁感线的动量守恒与焦耳热全过程' },
  { subject: 'math', label: '含参导数零点与切线放缩', prompt: '含参函数 f(x)=a·e^x - x^2 的单调性、极值与零点个数讨论' },
  { subject: 'chemistry', label: '化学平衡移动与勒夏特列', prompt: '可逆反应速率变化、化学平衡建立与温度压强扰动图像' },
]

export default function LearnStudio() {
  const { sessionId } = useParams()
  const id = Number(sessionId)
  if (id > 0) return <ActiveClassroom key={id} sessionId={id} />
  return <FocusedLauncher />
}

/** Layer 1: Ultra-clean Progressive Entry — 1 single primary action, supports Ctrl+V image paste */
function FocusedLauncher() {
  const navigate = useNavigate()
  const { notify } = useWorkspace()
  const [subject, setSubject] = useState<Subject>('physics')
  const [topic, setTopic] = useState('')
  const [pastedImg, setPastedImg] = useState<string | null>(null)
  const [skipProbe, setSkipProbe] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const sessions = useLoad(async () => (await api.get<SessionDetail[]>('/api/harness/sessions')).data, [])

  async function attachFile(file: File | null) {
    if (!file) return
    try {
      const url = await readImageFileAsDataUrl(file)
      setPastedImg(url)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  async function launch(customTopic?: string, customSubject?: Subject) {
    const t = (customTopic ?? topic).trim()
    const img = customTopic ? null : pastedImg
    if ((!t && !img) || busy) return
    setBusy(true)
    try {
      const { data } = await api.post<SessionDetail>(
        '/api/harness/sessions',
        {
          topic: t,
          subject: customSubject ?? subject,
          mode: 'teach',
          skip_probe: skipProbe,
          defer_run: true,
          image_data_url: img || undefined,
        },
        { timeout: 30000 },
      )
      navigate('/learn/' + data.id)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="learn-launcher">
      <div className="learn-launcher-inner">
        <div className="learn-mark">
          <Sparkles size={22} />
        </div>
        <h1>今天想真正搞懂什么？</h1>
        <p className="learn-sub">
          支持直接 <strong>Ctrl+V 粘贴题目截图</strong> 或输入知识点——先用 1 道摸底探针定位起点，再逐阶精讲并实时生成交互仿真。
        </p>

        <form
          className="learn-box"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void attachFile(getDroppedImageFile(e))
          }}
          onSubmit={(e) => {
            e.preventDefault()
            void launch()
          }}
        >
          {pastedImg && (
            <div className="flex items-center gap-2.5 pb-2 mb-1 border-b border-[var(--line)]">
              <div className="relative inline-block">
                <img
                  src={pastedImg}
                  alt="已粘贴的题目截图"
                  className="h-16 max-w-[160px] object-cover rounded-lg border border-[var(--line)]"
                />
                <button
                  type="button"
                  onClick={() => setPastedImg(null)}
                  aria-label="移除图片"
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 text-white grid place-items-center border border-white/20"
                >
                  <X size={11} />
                </button>
              </div>
              <span className="muted text-xs">已粘贴题目图片，大模型将自动识图读题并讲解（可补充要求或直接开始）</span>
            </div>
          )}
          <textarea
            rows={3}
            value={topic}
            disabled={busy}
            onChange={(e) => setTopic(e.target.value)}
            onPaste={(e) => {
              const f = getPastedImageFile(e)
              if (f) {
                e.preventDefault()
                void attachFile(f)
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void launch()
              }
            }}
            placeholder="输入知识点、章节名称，或直接 Ctrl+V 粘贴一道高中物理/数学/化学大题截图…"
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void attachFile(e.target.files?.[0] || null)
              e.target.value = ''
            }}
          />
          <div className="learn-box-bar">
            <div className="row">
              {(['math', 'physics', 'chemistry'] as Subject[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={'learn-sub-chip' + (subject === s ? ' is-on' : '')}
                  onClick={() => setSubject(s)}
                >
                  {subCn[s]}
                </button>
              ))}
              <button
                type="button"
                className="learn-sub-chip inline-flex items-center gap-1"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                title="上传或直接 Ctrl+V 粘贴题目截图"
              >
                <ImagePlus size={13} />
                识图
              </button>
              <label className="learn-skip-toggle">
                <input
                  type="checkbox"
                  checked={skipProbe}
                  onChange={(e) => setSkipProbe(e.target.checked)}
                />
                跳过摸底直接精讲
              </label>
            </div>
            <div className="row">
              <ModelSwitcher align="up" compact />
              <button
                type="submit"
                className="learn-go-btn"
                disabled={busy || (topic.trim().length < 2 && !pastedImg)}
              >
                {busy ? '正在进入课堂…' : '开始学习'}
                <ArrowUp size={15} />
              </button>
            </div>
          </div>
        </form>

        <div className="learn-quick-grid">
          {quickTopics.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={busy}
              className="learn-quick-card"
              onClick={() => void launch(item.prompt, item.subject)}
            >
              <span className="badge blue">{subCn[item.subject]}</span>
              <strong>{item.label}</strong>
            </button>
          ))}
        </div>

        <div className="learn-foot-links">
          <Link to="/textbooks" className="link text-xs">
            <BookOpen size={14} />
            从整本课本目录选章精讲
          </Link>
          <Link to="/graph" className="link text-xs">
            <Orbit size={14} />
            回到知识星图挑节点
          </Link>
        </div>

        {sessions.data && sessions.data.length > 0 && (
          <div className="learn-recent">
            <div className="learn-recent-label">继续上次的递进课堂</div>
            <div className="learn-recent-list">
              {sessions.data.slice(0, 6).map((s) => {
                const doneCount = s.plan?.nodes?.filter((n) => n.status === 'mastered').length || 0
                const totalCount = s.plan?.nodes?.length || 0
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="learn-recent-item"
                    onClick={() => navigate('/learn/' + s.id)}
                  >
                    <span className="badge">{subCn[s.subject]}</span>
                    <span className="truncate flex-1 text-left font-medium">{s.title}</span>
                    <span className="muted text-xs">
                      {s.phase === 'probing'
                        ? '待摸底'
                        : totalCount > 0
                          ? `${doneCount}/${totalCount} 步`
                          : '进行中'}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Layer 2 -> 3 -> 4: Distraction-Free Progressive Classroom (GPT's 4-control top bar) */
function ActiveClassroom({ sessionId }: { sessionId: number }) {
  const navigate = useNavigate()
  const { notify } = useWorkspace()
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<SessionDetail>('/api/harness/sessions/' + sessionId)).data,
    [sessionId],
  )
  const [session, setSession] = useState<SessionDetail | null>(null)
  const [planOpen, setPlanOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [input, setInput] = useState('')
  const [chatImg, setChatImg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [liveLog, setLiveLog] = useState<ThinkingLog | null>(null)
  const [streamDelta, setStreamDelta] = useState('')
  const feedRef = useRef<HTMLDivElement>(null)
  const chatFileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const autoStartedRef = useRef(false)

  async function attachChatFile(file: File | null) {
    if (!file) return
    try {
      const url = await readImageFileAsDataUrl(file)
      setChatImg(url)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  useEffect(() => {
    if (data) setSession(data)
  }, [data])

  // Live 0.2s stopwatch while streaming so user always sees real-time progress
  useEffect(() => {
    if (!busy) return
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      setLiveLog((prev) =>
        prev && prev.running
          ? { ...prev, elapsedSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)) }
          : prev,
      )
    }, 200)
    return () => window.clearInterval(timer)
  }, [busy])

  // Cancel any in-flight SSE stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  // Auto-trigger streaming opening turn after instant defer_run navigation from /learn or /graph
  useEffect(() => {
    if (!session || autoStartedRef.current || busy) return
    const ts = session.turns || []
    if (ts.length > 0 && ts.every((t) => t.role === 'user')) {
      autoStartedRef.current = true
      void respond({ initial_run: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.turns?.length])

  useEffect(() => {
    const el = feedRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [session?.turns?.length, busy, liveLog?.steps.length, liveLog?.thoughtText.length, streamDelta.length])

  function stopStreaming() {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setLiveLog((prev) => (prev ? { ...prev, running: false } : null))
    notify('已停止当前生成')
  }

  async function respond(payload: {
    message?: string
    answer?: { turn_id: number; choice_id?: string; text?: string; thinking?: string }
    request_demo?: boolean
    request_video?: boolean
    initial_run?: boolean
    image_data_url?: string
  }) {
    if (busy) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setStreamDelta('')
    setLiveLog({
      steps: [
        {
          stage: 'connect',
          label: payload.initial_run
            ? '已进入课堂 · 正在建立大模型连接与上下文…'
            : payload.request_demo
              ? '正在调度技能 interactive-sim-builder…'
              : '正在连接大模型分析你的输入…',
          elapsed_s: 0,
        },
      ],
      thoughtText: '',
      elapsedSec: 0,
      running: true,
    })

    if (payload.message) setInput('')
    if (payload.image_data_url) setChatImg(null)

    try {
      await postSSE(`/api/harness/sessions/${sessionId}/stream`, payload as Record<string, unknown>, {
        signal: ctrl.signal,
        onEvent: (ev, evData) => {
          if (ev === 'status') {
            const step: ThinkingStep = {
              stage: String(evData.stage || 'step'),
              label: String(evData.label || '处理中…'),
              detail: evData.detail ? String(evData.detail) : undefined,
              elapsed_s: typeof evData.elapsed_s === 'number' ? evData.elapsed_s : undefined,
            }
            setLiveLog((prev) => {
              if (!prev) return prev
              const nextSteps = [...prev.steps]
              // Update last step in place if same stage (e.g., KB counter)
              if (nextSteps.length && nextSteps[nextSteps.length - 1].stage === step.stage) {
                nextSteps[nextSteps.length - 1] = step
              } else {
                nextSteps.push(step)
              }
              return { ...prev, steps: nextSteps }
            })
          } else if (ev === 'thinking') {
            const delta = String(evData.delta || '')
            if (delta) {
              setLiveLog((prev) => (prev ? { ...prev, thoughtText: prev.thoughtText + delta } : prev))
            }
          } else if (ev === 'delta') {
            const delta = String(evData.delta || '')
            if (delta) setStreamDelta((prev) => prev + delta)
          } else if (ev === 'session') {
            setSession(evData as unknown as SessionDetail)
            setStreamDelta('')
          } else if (ev === 'error') {
            notify(String(evData.message || '生成失败'), 'error')
          }
        },
      })
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') {
        notify(errorMessage(e), 'error')
      }
    } finally {
      abortRef.current = null
      setBusy(false)
      setStreamDelta('')
      setLiveLog((prev) => (prev ? { ...prev, running: false } : null))
    }
  }

  async function extractToGraph() {
    if (extracting) return
    setExtracting(true)
    setMoreOpen(false)
    try {
      const { data: res } = await api.post<{ added_nodes: number; added_edges: number }>(
        `/api/harness/sessions/${sessionId}/extract`,
      )
      notify(`已将本课抽取为 ${res.added_nodes} 个命题节点与 ${res.added_edges} 条推理链写入星图`)
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setExtracting(false)
    }
  }

  async function removeSession() {
    if (!confirm('确认删除这节课堂记录？')) return
    try {
      await api.delete(`/api/harness/sessions/${sessionId}`)
      navigate('/learn')
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  if (loading && !session) return <Loading />
  if (error && !session) return <ErrorNotice error={error} retry={reload} />
  if (!session) return null

  const nodes = session.plan?.nodes ?? []
  const curIdx = Math.max(0, nodes.findIndex((n) => n.id === session.current_node_id))
  const curNode = nodes[curIdx]
  const masteredCount = nodes.filter((n) => n.status === 'mastered').length
  const turns = session.turns ?? []

  return (
    <div className="learn-room">
      {/* GPT Iron Law: ONLY 4 calm top-bar items: Back, Progress Pill, Demo, More */}
      <header className="learn-topbar">
        <button type="button" className="learn-top-back" onClick={() => navigate('/learn')}>
          <ArrowLeft size={16} />
          <span>返回</span>
        </button>

        <div className="learn-progress-wrap">
          <button
            type="button"
            className="learn-progress-pill"
            onClick={() => nodes.length > 0 && setPlanOpen((v) => !v)}
          >
            <span className="learn-phase-dot" />
            <span className="truncate">
              {session.phase === 'probing'
                ? '第 1 阶 · 摸底探针'
                : session.phase === 'completed'
                  ? `已完成全部 ${nodes.length} 步 · ${session.title}`
                  : curNode
                    ? `第 ${curIdx + 1}/${nodes.length} 步 · ${curNode.title}`
                    : session.title}
            </span>
            {nodes.length > 0 && <ChevronDown size={14} />}
          </button>

          {planOpen && nodes.length > 0 && (
            <div className="learn-plan-popover">
              <div className="learn-plan-head">
                <strong>本课前置依赖路线图</strong>
                <span>{masteredCount}/{nodes.length} 已掌握</span>
              </div>
              <ol className="learn-plan-steps">
                {nodes.map((n, i) => (
                  <li key={n.id} className={'is-' + n.status}>
                    {n.status === 'mastered' ? (
                      <CheckCircle2 size={15} className="text-[var(--teal)]" />
                    ) : n.status === 'current' ? (
                      <Sparkles size={15} className="text-[var(--blue)]" />
                    ) : (
                      <Circle size={15} className="opacity-40" />
                    )}
                    <span>
                      {i + 1}. {n.title}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>

        <div className="row shrink-0 relative">
          <button
            type="button"
            className="learn-demo-btn"
            disabled={busy}
            onClick={() => void respond({ message: '请为当前这一步生成动态交互过程演示', request_demo: true })}
            title="原位生成本题/本步的动态交互演示与视频录制"
          >
            <Film size={15} />
            <span>动态演示</span>
          </button>

          <button
            type="button"
            className="icon-btn"
            aria-label="更多课堂工具"
            onClick={() => setMoreOpen((v) => !v)}
          >
            <MoreHorizontal size={18} />
          </button>

          {moreOpen && (
            <div className="learn-more-menu">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMoreOpen(false)
                  void respond({ message: '请为当前内容生成 3Blue1Brown 风格分镜讲解视频与 Manim 脚本', request_video: true })
                }}
              >
                <Film size={14} />
                生成分镜讲解视频 + Manim
              </button>
              <button type="button" onClick={() => void extractToGraph()} disabled={extracting}>
                <Orbit size={14} />
                {extracting ? '正在抽取命题…' : '沉淀本课推理链到星图'}
              </button>
              <button type="button" onClick={() => navigate('/learn')}>
                <Plus size={14} />
                开启新的一堂课
              </button>
              <button type="button" onClick={() => navigate('/graph')}>
                <Orbit size={14} />
                查看个人知识星图
              </button>
              <button type="button" className="is-danger" onClick={() => void removeSession()}>
                <Trash2 size={14} />
                删除本节课堂
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Single-column generous reading narrative stream */}
      <div className="learn-feed" ref={feedRef}>
        <div className="learn-feed-inner">
          <div className="learn-lesson-title">
            <span className="badge blue">{subCn[session.subject]}</span>
            <h2>{session.title}</h2>
          </div>

          {turns.map((turn, idx) => {
            const prevPhase = idx > 0 ? turns[idx - 1].phase : null
            const showDivider = prevPhase && prevPhase !== turn.phase
            return (
              <div key={turn.id} className="learn-turn-wrap">
                {showDivider && (
                  <div className="learn-phase-divider">
                    <span>
                      {turn.phase === 'teaching'
                        ? '摸底完成 · 进入路线图逐阶精讲'
                        : turn.phase === 'completed'
                          ? '本课主干已打通 · 命题已写入星图'
                          : turn.phase}
                    </span>
                  </div>
                )}

                {turn.role === 'user' ? (
                  <div className="learn-user-row">
                    <div className="learn-user-pill">
                      {turn.widget?.kind === 'user_image' && turn.widget.image_data_url && (
                        <img
                          src={turn.widget.image_data_url}
                          alt="学生粘贴的图片"
                          className="max-h-56 max-w-full rounded-lg mb-2 border border-black/10 block"
                        />
                      )}
                      <MathText text={turn.content_md} />
                    </div>
                  </div>
                ) : turn.role === 'demo_artifact' &&
                  (turn.widget?.kind === 'sandbox_demo' || turn.widget?.kind === 'sandbox_video') ? (
                  <div className="learn-demo-inline">
                    <SandboxArtifactFrame
                      artifact={turn.widget.artifact}
                      problemText={turn.widget.brief || session.title}
                      allowRefine={turn.widget.kind === 'sandbox_demo'}
                    />
                  </div>
                ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'demo' ? (
                  <div className="learn-demo-inline">
                    <div className="learn-demo-tag">
                      <Film size={13} />
                      <span>Teacher 自主构建动态交互仿真（支持调参与录制导出视频）</span>
                    </div>
                    <EmbeddedDemo visual={turn.widget.visual} />
                  </div>
                ) : (
                  <article className="learn-ai-turn">
                    <MarkdownMath markdown={turn.content_md} />

                    {turn.widget?.kind === 'quiz' && (
                      <InlineQuizCard
                        turnId={turn.id}
                        widget={turn.widget}
                        busy={busy}
                        onAnswer={(choiceId, thinking) =>
                          void respond({ answer: { turn_id: turn.id, choice_id: choiceId, thinking } })
                        }
                      />
                    )}

                    {turn.widget?.kind === 'explain' && (
                      <InlineExplainCard
                        turnId={turn.id}
                        widget={turn.widget}
                        busy={busy}
                        onAnswer={(text) =>
                          void respond({ answer: { turn_id: turn.id, text } })
                        }
                      />
                    )}
                  </article>
                )}
              </div>
            )
          })}

          {liveLog && (
            <div className="learn-turn-wrap space-y-3">
              <ThinkingPanel
                log={liveLog}
                onStop={busy ? stopStreaming : undefined}
                defaultOpen={busy}
              />
              {streamDelta && (
                <article className="learn-ai-turn">
                  <MarkdownMath markdown={streamDelta} />
                </article>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Minimal Calm Bottom Composer (supports Ctrl+V screenshot paste & image upload) */}
      <div
        className="learn-composer-wrap"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void attachChatFile(getDroppedImageFile(e))
        }}
      >
        {chatImg && (
          <div className="max-w-[760px] mx-auto mb-2 flex items-center gap-2.5 px-2">
            <div className="relative inline-block">
              <img
                src={chatImg}
                alt="待发送图片"
                className="h-14 max-w-[140px] object-cover rounded-lg border border-[var(--line)]"
              />
              <button
                type="button"
                onClick={() => setChatImg(null)}
                aria-label="移除图片"
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 text-white grid place-items-center border border-white/20"
              >
                <X size={11} />
              </button>
            </div>
            <span className="muted text-xs">已粘贴图片，按回车或点击发送即可让大模型识图讲解</span>
          </div>
        )}
        <form
          className="learn-composer"
          onSubmit={(e) => {
            e.preventDefault()
            if (input.trim() || chatImg) {
              void respond({
                message: input.trim(),
                image_data_url: chatImg || undefined,
              })
            }
          }}
        >
          <input
            ref={chatFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void attachChatFile(e.target.files?.[0] || null)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className="icon-btn shrink-0"
            disabled={busy}
            onClick={() => chatFileRef.current?.click()}
            title="上传图片（或直接在输入框 Ctrl+V 粘贴截图）"
            aria-label="上传图片"
          >
            <ImagePlus size={16} />
          </button>
          <input
            value={input}
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const f = getPastedImageFile(e)
              if (f) {
                e.preventDefault()
                void attachChatFile(f)
              }
            }}
            placeholder="追问细节，或直接 Ctrl+V 粘贴题目/草稿截图让 AI 识图讲解…"
          />
          <ModelSwitcher align="up" compact />
          {busy ? (
            <button
              type="button"
              onClick={stopStreaming}
              className="gpt-send-btn !bg-rose-600 !text-white"
              title="停止生成"
              aria-label="停止生成"
            >
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              className="gpt-send-btn"
              disabled={!input.trim() && !chatImg}
              aria-label="发送"
            >
              <ArrowUp size={17} />
            </button>
          )}
        </form>
      </div>
    </div>
  )
}

function InlineQuizCard({
  widget,
  busy,
  onAnswer,
}: {
  turnId: number
  widget: QuizWidget
  busy: boolean
  onAnswer: (choiceId: string, thinking: string) => void
}) {
  const [picked, setPicked] = useState('')
  const [thinking, setThinking] = useState('')
  const [showThink, setShowThink] = useState(false)
  const answered = widget.answered
  const roleLabel =
    widget.role === 'probe' ? '摸底探针' : widget.role === 'predict' ? '先做预判' : '即时检验'

  return (
    <div className={'learn-card' + (answered ? ' is-done' : '')}>
      <div className="learn-card-head">
        <span className="badge blue">{roleLabel}</span>
        {answered && (
          <span className={answered.is_correct ? 'badge teal' : 'badge amber'}>
            {answered.is_dont_know ? '已标记待搭建' : answered.is_correct ? '回答准确' : '发现认知切入点'}
          </span>
        )}
      </div>
      <div className="learn-card-q">
        <MathText text={widget.question} />
      </div>

      <div className="learn-opt-list">
        {widget.options.map((opt) => {
          const isChosen = answered ? answered.choice_id === opt.id : picked === opt.id
          const isRight = answered && widget.correct_id === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              disabled={!!answered || busy}
              className={
                'learn-opt' +
                (isChosen ? ' is-picked' : '') +
                (isRight ? ' is-right' : '')
              }
              onClick={() => setPicked(opt.id)}
            >
              <span className="learn-opt-key">{opt.id.toUpperCase()}</span>
              <span className="flex-1 text-left">
                <MathText text={opt.label} />
              </span>
              {isRight && <Check size={15} className="text-[var(--teal)]" />}
            </button>
          )
        })}

        {widget.allow_dont_know !== false && !answered && (
          <button
            type="button"
            disabled={busy}
            className={'learn-opt is-idk' + (picked === 'idk' ? ' is-picked' : '')}
            onClick={() => setPicked('idk')}
          >
            <HelpCircle size={15} />
            <span>我还不太确定（别猜，直接从直觉带我建立）</span>
          </button>
        )}
      </div>

      {!answered ? (
        <div className="learn-card-foot">
          {showThink ? (
            <input
              className="field flex-1 text-xs"
              value={thinking}
              onChange={(e) => setThinking(e.target.value)}
              placeholder="可选：写一句你的判断依据，AI 会针对你的思路精准纠偏…"
            />
          ) : (
            <button
              type="button"
              className="link text-xs"
              onClick={() => setShowThink(true)}
            >
              + 附上我的思路（可选）
            </button>
          )}
          <button
            type="button"
            className="btn primary"
            disabled={!picked || busy}
            onClick={() => onAnswer(picked, thinking)}
          >
            提交并继续
          </button>
        </div>
      ) : (
        widget.explanation && (
          <div className="learn-card-explain">
            <strong>点拨：</strong>
            <MathText text={widget.explanation} />
          </div>
        )
      )}
    </div>
  )
}

function InlineExplainCard({
  widget,
  busy,
  onAnswer,
}: {
  turnId: number
  widget: ExplainWidget
  busy: boolean
  onAnswer: (text: string) => void
}) {
  const [text, setText] = useState('')
  const answered = widget.answered

  return (
    <div className={'learn-card' + (answered ? ' is-done' : '')}>
      <div className="learn-card-head">
        <span className="badge teal">口述复盘 · 检验真理解</span>
      </div>
      <div className="learn-card-q">
        <MathText text={widget.prompt} />
      </div>

      {!answered ? (
        <div className="stack">
          <textarea
            className="field w-full"
            rows={3}
            disabled={busy}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="用你自己的话写 1~2 句，提交后对照参考标准…"
          />
          <div className="row justify-end">
            <button
              type="button"
              className="btn primary"
              disabled={text.trim().length < 2 || busy}
              onClick={() => onAnswer(text.trim())}
            >
              提交理解并继续
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="rounded-lg bg-[var(--surface-2)] p-3 text-xs">
            <strong className="muted">你的复述：</strong> {answered.text}
          </div>
          <div className="learn-card-explain">
            <strong>核心标准（提交前已锁定）：</strong>
            <MathText text={widget.committed_answer} />
          </div>
        </div>
      )}
    </div>
  )
}

function EmbeddedDemo({ visual }: { visual: DynamicVisualResult }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className={'sim-card' + (expanded ? ' is-expanded' : '')}>
      <div className="sim-card-head">
        <strong className="text-sm truncate">{visual.title}</strong>
        <button type="button" className="btn text-xs" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起全屏' : '全屏演示'}
        </button>
      </div>
      {visual.summary && <p className="sim-card-summary">{visual.summary}</p>}
      <iframe
        title={visual.title}
        className="sim-iframe"
        sandbox="allow-scripts allow-downloads"
        srcDoc={visual.html}
      />
    </div>
  )
}

// Keep unused import check clean when DynamicSimPlayer is used in other views
export { DynamicSimPlayer }
