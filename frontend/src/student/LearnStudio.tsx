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
  FileUp,
  Film,
  HelpCircle,
  ImagePlus,
  Layers,
  MoreHorizontal,
  Orbit,
  PenTool,
  Plus,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import BrandMark from '../BrandMark'
import { getDroppedImageFile, getPastedImageFile, readImageFileAsDataUrl } from '../imagePaste'
import { postSSE } from '../sseClient'
import ThinkingPanel, { type ThinkingLog } from '../ThinkingPanel'
import { MarkdownMath } from '../MarkdownMath'
import ModelSwitcher from '../ModelSwitcher'
import DynamicSimPlayer, { type DynamicVisualResult } from '../DynamicSimPlayer'
import SandboxArtifactFrame, { type SandboxArtifact } from '../SandboxArtifactFrame'
import ChemistryScene, { type ChemistrySceneSpec, type ChemistryVerificationBadge } from '../ChemistryScene'
import DrawingPadModal from '../DrawingPadModal'
import PhysicsScene, { type PhysicsSceneSpec, type PhysicsVerificationBadge } from '../PhysicsScene'
import StemScene, { type StemSceneSpec, type StemVerificationBadge } from '../StemScene'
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
  role: 'probe' | 'predict' | 'check' | 'transfer'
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

interface StemSceneWidget {
  kind: 'stem_scene'
  title: string
  brief?: string
  scene: StemSceneSpec
}

interface PhysicsSceneWidget {
  kind: 'physics_scene'
  title: string
  brief?: string
  scene: PhysicsSceneSpec
}

interface ChemistrySceneWidget {
  kind: 'chemistry_scene'
  title: string
  brief?: string
  scene: ChemistrySceneSpec
}

interface OcrExamQuestion {
  index: number
  subject: Subject
  title: string
  question_md: string
  formulas: string[]
}

interface UserImageWidget {
  kind: 'user_image'
  image_data_url: string
}

interface TurnUsage {
  provider?: string
  model_name?: string
  elapsed_ms?: number
  est_total_tokens?: number
  tools?: string[]
}

interface EvidenceSummary {
  total_records: number
  stages_done: { predict: boolean; observe: boolean; explain: boolean; transfer: boolean }
  transfer_passed: boolean
}

interface LearningTurnOut {
  id: number
  role: 'user' | 'assistant' | 'demo_artifact'
  phase: string
  content_md: string
  widget:
    | QuizWidget
    | ExplainWidget
    | DemoWidget
    | SandboxDemoWidget
    | StemSceneWidget
    | PhysicsSceneWidget
    | ChemistrySceneWidget
    | UserImageWidget
    | null
  usage?: TurnUsage | null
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
  evidence?: EvidenceSummary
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

function pickRandomGreeting(displayName: string): string {
  const short = (displayName || '').split(/[（(]/)[0].trim()
  const hour = new Date().getHours()
  const timeGreeting =
    hour < 6
      ? short ? `夜深了，${short}` : '夜深了，还在攻克哪一题？'
      : hour < 11
        ? short ? `早上好，${short}` : '早上好，今天从哪开始？'
        : hour < 14
          ? short ? `中午好，${short}` : '午间片刻，聊一道题？'
          : hour < 18
            ? short ? `下午好，${short}` : '下午好，想推演什么？'
            : short ? `晚上好，${short}` : '晚上好，今晚想弄懂什么？'

  const pool = [
    timeGreeting,
    '今天想弄懂什么？',
    '想一起推演什么？',
    '哪道题卡住了？发来聊聊',
    '随时发一道题，我们边画边推',
    '有什么数理化疑惑，直接问',
    '准备从哪个原理切入？',
    '贴一道题，或聊一个直觉',
    '思路卡在哪一步，我们拆开看',
    ...(short ? [`${short}，今天从哪一题开始？`] : []),
  ]

  let last = ''
  try {
    last = sessionStorage.getItem('orrery.lastGreeting') || ''
  } catch {
    /* ignore storage issues */
  }
  const candidates = pool.filter((g) => g !== last)
  const chosen = candidates[Math.floor(Math.random() * candidates.length)] || pool[0]
  try {
    sessionStorage.setItem('orrery.lastGreeting', chosen)
  } catch {
    /* ignore */
  }
  return chosen
}

/** Layer 1: Ultra-clean Progressive Entry — 1 single primary action, supports Ctrl+V image paste */
function FocusedLauncher() {
  const navigate = useNavigate()
  const { user, notify } = useWorkspace()
  const [greeting] = useState(() => pickRandomGreeting(user.display_name))
  const [subject, setSubject] = useState<Subject>('physics')
  const [topic, setTopic] = useState('')
  const [pastedImg, setPastedImg] = useState<string | null>(null)
  const [skipProbe, setSkipProbe] = useState(true)
  const [busy, setBusy] = useState(false)
  const [sketchOpen, setSketchOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrQuestions, setOcrQuestions] = useState<OcrExamQuestion[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const ocrFileRef = useRef<HTMLInputElement>(null)
  const toolsMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!toolsOpen) return
    const onDown = (e: PointerEvent) => {
      if (!toolsMenuRef.current?.contains(e.target as Node)) setToolsOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [toolsOpen])

  async function attachFile(file: File | null) {
    if (!file) return
    try {
      const url = await readImageFileAsDataUrl(file)
      setPastedImg(url)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  async function runExamOcr(file: File | null) {
    if (!file || ocrBusy) return
    setOcrBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('subject', subject)
      const { data } = await api.post<{ questions: OcrExamQuestion[]; engine: string }>('/api/harness/ocr-exam', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 120000,
      })
      setOcrQuestions(data.questions || [])
      notify(`试卷拆题完成（${data.engine}）：共识别 ${data.questions?.length || 0} 道题目`)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setOcrBusy(false)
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
        <div className="learn-greeting-row">
          <span className="learn-claude-glyph">
            <BrandMark size={36} />
          </span>
          <h1>{greeting}</h1>
        </div>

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
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--ink)] text-[var(--surface)] grid place-items-center"
                >
                  <X size={11} />
                </button>
              </div>
              <span className="muted text-xs">已粘贴题目截图，可直接回车开始识图精讲</span>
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
            placeholder="向 Orrery 提问，或 Ctrl+V 粘贴题目截图…"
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
          <input
            ref={ocrFileRef}
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            onChange={(e) => {
              void runExamOcr(e.target.files?.[0] || null)
              e.target.value = ''
            }}
          />
          <div className="learn-box-bar">
            <div className="learn-bar-left">
              <div className="relative" ref={toolsMenuRef}>
                <button
                  type="button"
                  className={'learn-plus-btn' + (toolsOpen ? ' is-open' : '')}
                  disabled={busy}
                  aria-expanded={toolsOpen}
                  aria-label="添加附件或工具"
                  title="识图、手绘草图、试卷 OCR 与模式设置"
                  onClick={() => setToolsOpen((v) => !v)}
                >
                  <Plus size={16} />
                </button>
                {toolsOpen && (
                  <div className="learn-tools-popover" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setToolsOpen(false)
                        fileRef.current?.click()
                      }}
                    >
                      <ImagePlus size={15} />
                      <span>上传图片识图</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setToolsOpen(false)
                        setSketchOpen(true)
                      }}
                    >
                      <PenTool size={15} />
                      <span>手绘受力图 / 几何草图</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={ocrBusy}
                      onClick={() => {
                        setToolsOpen(false)
                        ocrFileRef.current?.click()
                      }}
                    >
                      <FileUp size={15} />
                      <span>{ocrBusy ? '正在识别拆卷…' : '整页试卷拆题 OCR'}</span>
                    </button>
                    <div className="learn-tools-sep" />
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={!skipProbe}
                      onClick={() => {
                        setSkipProbe((v) => !v)
                        setToolsOpen(false)
                      }}
                    >
                      <Sparkles size={15} />
                      <span className="flex-1 text-left">摸底引导模式</span>
                      {!skipProbe && <Check size={14} className="text-[var(--primary)]" />}
                    </button>
                  </div>
                )}
              </div>

              <div className="learn-sub-seg" role="group" aria-label="学科偏好">
                {(['physics', 'math', 'chemistry'] as Subject[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={'learn-sub-chip' + (subject === s ? ' is-on' : '')}
                    onClick={() => setSubject(s)}
                  >
                    {subCn[s]}
                  </button>
                ))}
              </div>

              {!skipProbe && (
                <button
                  type="button"
                  className="learn-mode-pill"
                  onClick={() => setSkipProbe(true)}
                  title="点击关闭摸底引导，切回直接问答"
                >
                  <span>引导模式</span>
                  <X size={11} />
                </button>
              )}
              {ocrBusy && <span className="text-xs muted">正在拆卷…</span>}
            </div>

            <div className="learn-bar-right">
              <ModelSwitcher align="up" compact />
              <button
                type="submit"
                className="learn-go-btn"
                disabled={busy || (topic.trim().length < 2 && !pastedImg)}
                aria-label="发送"
                title="发送"
              >
                <ArrowUp size={16} />
              </button>
            </div>
          </div>
        </form>

        {ocrQuestions.length > 0 && (
          <div className="w-full max-w-[720px] rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-left space-y-2.5">
            <div className="flex items-center justify-between text-xs muted">
              <span>已识别出 {ocrQuestions.length} 道试卷题目 · 点击任意一题立刻开启 Orrery 精讲</span>
              <button
                type="button"
                className="bg-transparent border-0 text-xs muted cursor-pointer"
                onClick={() => setOcrQuestions([])}
              >
                收起
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {ocrQuestions.map((q) => (
                <button
                  key={q.index}
                  type="button"
                  disabled={busy}
                  onClick={() => void launch(q.question_md, q.subject)}
                  className="w-full text-left rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 hover:border-[var(--primary)] transition cursor-pointer"
                >
                  <div className="text-xs font-medium text-[var(--primary)]">
                    第 {q.index} 题 · {subCn[q.subject]} · <MathText text={q.title} />
                  </div>
                  <div className="text-xs muted line-clamp-2 mt-0.5">
                    <MathText text={q.question_md} />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="learn-quick-pills">
          {quickTopics.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={busy}
              className="learn-quick-pill"
              onClick={() => void launch(item.prompt, item.subject)}
            >
              <span>{subCn[item.subject]}</span>
              {item.label}
            </button>
          ))}
        </div>

        <div className="learn-foot-links">
          <Link to="/textbooks" className="inline-flex items-center gap-1.5">
            <BookOpen size={13} />
            从课本目录选章精讲
          </Link>
          <Link to="/graph" className="inline-flex items-center gap-1.5">
            <Orbit size={13} />
            查看个人知识星图
          </Link>
          <Link to="/flashcards" className="inline-flex items-center gap-1.5">
            <Layers size={13} />
            每日星图复习卡
          </Link>
        </div>
      </div>
      {sketchOpen && (
        <DrawingPadModal
          onClose={() => setSketchOpen(false)}
          onAttach={(url) => {
            setPastedImg(url)
            notify('已附上你的手绘受力/几何草图，按回车即可让 Orrery 点评')
          }}
        />
      )}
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
  const [chatSketchOpen, setChatSketchOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [liveLog, setLiveLog] = useState<ThinkingLog | null>(null)
  const [streamDelta, setStreamDelta] = useState('')
  const [activeArtifact, setActiveArtifact] = useState<
    | {
        kind: 'sandbox'
        turnId: number
        artifact: SandboxArtifact
        problemText: string
        allowRefine: boolean
      }
    | {
        kind: 'stem_scene'
        turnId: number
        title: string
        scene: StemSceneSpec
      }
    | {
        kind: 'physics_scene'
        turnId: number
        title: string
        scene: PhysicsSceneSpec
      }
    | {
        kind: 'chemistry_scene'
        turnId: number
        title: string
        scene: ChemistrySceneSpec
      }
    | null
  >(null)
  const [lastUsage, setLastUsage] = useState<TurnUsage | null>(null)
  const [lastShareUrl, setLastShareUrl] = useState<string | null>(null)
  const feedRef = useRef<HTMLDivElement>(null)
  const chatFileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const autoStartedRef = useRef(false)
  const lastOpenedTurnRef = useRef<number>(0)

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

  // Auto-open the newest generated interactive simulation, native Mafs/RK4 lab, or video in right pane
  useEffect(() => {
    if (!session?.turns?.length) return
    const latestArt = [...session.turns]
      .reverse()
      .find(
        (t) =>
          t.role === 'demo_artifact' &&
          (t.widget?.kind === 'sandbox_demo' ||
            t.widget?.kind === 'sandbox_video' ||
            t.widget?.kind === 'stem_scene' ||
            t.widget?.kind === 'physics_scene' ||
            t.widget?.kind === 'chemistry_scene'),
      )
    if (latestArt && latestArt.id !== lastOpenedTurnRef.current) {
      if (latestArt.widget?.kind === 'stem_scene') {
        lastOpenedTurnRef.current = latestArt.id
        setActiveArtifact({
          kind: 'stem_scene',
          turnId: latestArt.id,
          title: latestArt.widget.title,
          scene: latestArt.widget.scene,
        })
      } else if (latestArt.widget?.kind === 'physics_scene') {
        lastOpenedTurnRef.current = latestArt.id
        setActiveArtifact({
          kind: 'physics_scene',
          turnId: latestArt.id,
          title: latestArt.widget.title,
          scene: latestArt.widget.scene,
        })
      } else if (latestArt.widget?.kind === 'chemistry_scene') {
        lastOpenedTurnRef.current = latestArt.id
        setActiveArtifact({
          kind: 'chemistry_scene',
          turnId: latestArt.id,
          title: latestArt.widget.title,
          scene: latestArt.widget.scene,
        })
      } else if (
        latestArt.widget?.kind === 'sandbox_demo' ||
        latestArt.widget?.kind === 'sandbox_video'
      ) {
        lastOpenedTurnRef.current = latestArt.id
        setActiveArtifact({
          kind: 'sandbox',
          turnId: latestArt.id,
          artifact: latestArt.widget.artifact,
          problemText: latestArt.widget.brief || session.title,
          allowRefine: latestArt.widget.kind === 'sandbox_demo',
        })
      }
    }
  }, [session?.turns, session?.title])

  // Live 0.1s stopwatch while streaming so both the header and active step tick smoothly in real time
  useEffect(() => {
    if (!busy) return
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      const nextSec = Number(((Date.now() - startedAt) / 1000).toFixed(1))
      setLiveLog((prev) =>
        prev && prev.running
          ? { ...prev, elapsedSec: Math.max(prev.elapsedSec, nextSec) }
          : prev,
      )
    }, 100)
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
    observation_summary?: string
    request_demo?: boolean
    request_native_lab?: boolean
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
      steps: [],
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
          if (ev === 'ping') {
            const srvSec = typeof evData.elapsed_s === 'number' ? evData.elapsed_s : null
            if (srvSec !== null) {
              setLiveLog((prev) =>
                prev && prev.running ? { ...prev, elapsedSec: Math.max(prev.elapsedSec, srvSec) } : prev,
              )
            }
          } else if (ev === 'status') {
            setLiveLog((prev) => {
              if (!prev) return prev
              const nowSec =
                typeof evData.elapsed_s === 'number'
                  ? Math.max(evData.elapsed_s, prev.elapsedSec)
                  : prev.elapsedSec
              const nextSteps = [...prev.steps]
              const stage = String(evData.stage || 'step')
              const label = String(evData.label || '处理中…')
              const detail = evData.detail ? String(evData.detail) : undefined

              if (nextSteps.length && nextSteps[nextSteps.length - 1].stage === stage) {
                const cur = nextSteps[nextSteps.length - 1]
                nextSteps[nextSteps.length - 1] = {
                  ...cur,
                  label,
                  detail,
                  elapsed_s: nowSec,
                }
              } else {
                if (nextSteps.length) {
                  const last = nextSteps[nextSteps.length - 1]
                  const lastStart = last.startedAt ?? last.elapsed_s ?? 0
                  nextSteps[nextSteps.length - 1] = {
                    ...last,
                    duration_s: Number(Math.max(0, nowSec - lastStart).toFixed(1)),
                  }
                }
                nextSteps.push({
                  stage,
                  label,
                  detail,
                  startedAt: nowSec,
                  elapsed_s: nowSec,
                })
              }
              return { ...prev, elapsedSec: nowSec, steps: nextSteps }
            })
          } else if (ev === 'thinking') {
            const delta = String(evData.delta || '')
            if (delta) {
              setLiveLog((prev) => (prev ? { ...prev, thoughtText: prev.thoughtText + delta } : prev))
            }
          } else if (ev === 'delta') {
            const delta = String(evData.delta || '')
            if (delta) setStreamDelta((prev) => prev + delta)
          } else if (ev === 'usage') {
            setLastUsage(evData as unknown as TurnUsage)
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
      setLiveLog((prev) => {
        if (!prev) return null
        const steps = [...prev.steps]
        if (steps.length) {
          const last = steps[steps.length - 1]
          const lastStart = last.startedAt ?? last.elapsed_s ?? 0
          steps[steps.length - 1] = {
            ...last,
            duration_s: Number(Math.max(0.1, prev.elapsedSec - lastStart).toFixed(1)),
          }
        }
        return { ...prev, steps, running: false }
      })
    }
  }

  async function shareArtifact(
    artifactKind: 'stem_scene' | 'physics_scene' | 'chemistry_scene' | 'sandbox_demo',
    title: string,
    payload: unknown,
    verification?: unknown,
  ) {
    if (!session) return
    try {
      const { data } = await api.post<{ slug: string; share_url: string; version: number }>('/api/shares', {
        subject: session.subject,
        artifact_kind: artifactKind,
        title,
        payload,
        verification: verification ?? null,
        source_session_id: session.id,
      })
      const fullUrl = `${window.location.origin}${data.share_url}`
      setLastShareUrl(data.share_url)
      try {
        await navigator.clipboard.writeText(fullUrl)
        notify(`已生成公开实验卡片（v${data.version}）并复制链接：${data.share_url}`)
      } catch {
        notify(`已生成公开实验卡片（v${data.version}）：${fullUrl}`)
      }
    } catch (e) {
      notify(errorMessage(e), 'error')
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
              {session.phase === 'probing' ? (
                '第 1 阶 · 摸底探针'
              ) : session.phase === 'completed' ? (
                <>
                  已完成全部 {nodes.length} 步 · <MathText text={session.title} />
                </>
              ) : curNode ? (
                <>
                  第 {curIdx + 1}/{nodes.length} 步 · <MathText text={curNode.title} />
                </>
              ) : (
                <MathText text={session.title} />
              )}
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
                      {i + 1}. <MathText text={n.title} />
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

      {/* Claude Artifacts 46:54 Split-Pane Workspace */}
      <div className={'learn-workspace' + (activeArtifact ? ' has-artifact' : '')}>
        <div className="learn-chat-pane">
          <div className="learn-feed" ref={feedRef}>
            <div className="learn-feed-inner">
              <div className="learn-lesson-title">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="muted text-xs">{subCn[session.subject]} · POE-T 递进精讲</span>
                  {session.evidence && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      {(
                        [
                          ['predict', '预测'],
                          ['observe', '观察'],
                          ['explain', '解释'],
                          ['transfer', '迁移验证'],
                        ] as const
                      ).map(([key, label]) => {
                        const done = session.evidence?.stages_done?.[key]
                        const verified = key === 'transfer' && session.evidence?.transfer_passed
                        return (
                          <span
                            key={key}
                            className="px-2 py-0.5 rounded-full border"
                            style={{
                              borderColor: verified || done ? 'var(--primary)' : 'var(--line)',
                              background: verified
                                ? 'var(--soft)'
                                : done
                                  ? 'var(--surface-2)'
                                  : 'transparent',
                              color: verified || done ? 'var(--primary)' : 'var(--muted)',
                            }}
                          >
                            {verified ? '✓ ' : done ? '· ' : ''}
                            {label}
                          </span>
                        )
                      })}
                    </div>
                  )}
                </div>
                <h2><MathText text={session.title} /></h2>
                {lastUsage?.est_total_tokens ? (
                  <div className="muted text-[11px] mt-1">
                    最近一轮：{lastUsage.model_name || lastUsage.provider} · 约 {lastUsage.est_total_tokens} tokens ·{' '}
                    {((lastUsage.elapsed_ms || 0) / 1000).toFixed(1)}s
                  </div>
                ) : null}
                {lastShareUrl && (
                  <div className="mt-1.5 flex items-center gap-2 text-xs">
                    <span className="muted">公开实验卡片已生成：</span>
                    <Link
                      to={lastShareUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[var(--primary)] underline underline-offset-2"
                    >
                      {lastShareUrl}
                    </Link>
                  </div>
                )}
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
                              ? '本课主干已打通 · 命题已沉淀至个人星图'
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
                    ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'stem_scene' ? (
                      (() => {
                        const w = turn.widget
                        const isOpen = activeArtifact?.turnId === turn.id
                        const ok = !!w.scene?.verification?.verified
                        return (
                          <button
                            type="button"
                            className={'learn-artifact-chip' + (isOpen ? ' is-open' : '')}
                            onClick={() =>
                              setActiveArtifact(
                                isOpen
                                  ? null
                                  : {
                                      kind: 'stem_scene',
                                      turnId: turn.id,
                                      title: w.title,
                                      scene: w.scene,
                                    },
                              )
                            }
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="learn-artifact-chip-icon">
                                <Sparkles size={16} />
                              </span>
                              <div className="min-w-0 text-left">
                                <div className="text-sm font-medium truncate text-[var(--ink)]">
                                  <MathText text={w.title} />
                                </div>
                                <div className="text-xs muted">
                                  原生 Mafs 交互数学实验室 · {ok ? '✓ SymPy 符号演算已校验' : '待校验'}
                                </div>
                              </div>
                            </div>
                            <span className="text-xs font-medium text-[var(--primary)] shrink-0">
                              {isOpen ? '右侧已展开' : '打开实验'}
                            </span>
                          </button>
                        )
                      })()
                    ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'physics_scene' ? (
                      (() => {
                        const w = turn.widget
                        const isOpen = activeArtifact?.turnId === turn.id
                        const ok = !!w.scene?.verification?.verified
                        return (
                          <button
                            type="button"
                            className={'learn-artifact-chip' + (isOpen ? ' is-open' : '')}
                            onClick={() =>
                              setActiveArtifact(
                                isOpen
                                  ? null
                                  : {
                                      kind: 'physics_scene',
                                      turnId: turn.id,
                                      title: w.title,
                                      scene: w.scene,
                                    },
                              )
                            }
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="learn-artifact-chip-icon">
                                <Sparkles size={16} />
                              </span>
                              <div className="min-w-0 text-left">
                                <div className="text-sm font-medium truncate text-[var(--ink)]">
                                  <MathText text={w.title} />
                                </div>
                                <div className="text-xs muted">
                                  原生 RK4 物理交互实验室 · {ok ? '✓ L3 物理守恒已校验' : '待校验'}
                                </div>
                              </div>
                            </div>
                            <span className="text-xs font-medium text-[var(--primary)] shrink-0">
                              {isOpen ? '右侧已展开' : '打开实验'}
                            </span>
                          </button>
                        )
                      })()
                    ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'chemistry_scene' ? (
                      (() => {
                        const w = turn.widget
                        const isOpen = activeArtifact?.turnId === turn.id
                        const ok = !!w.scene?.verification?.verified
                        return (
                          <button
                            type="button"
                            className={'learn-artifact-chip' + (isOpen ? ' is-open' : '')}
                            onClick={() =>
                              setActiveArtifact(
                                isOpen
                                  ? null
                                  : {
                                      kind: 'chemistry_scene',
                                      turnId: turn.id,
                                      title: w.title,
                                      scene: w.scene,
                                    },
                              )
                            }
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="learn-artifact-chip-icon">
                                <Sparkles size={16} />
                              </span>
                              <div className="min-w-0 text-left">
                                <div className="text-sm font-medium truncate text-[var(--ink)]">
                                  <MathText text={w.title} />
                                </div>
                                <div className="text-xs muted">
                                  原生化学 3D/平衡实验室 · {ok ? '✓ L3 化学计量与平衡已校验' : '待校验'}
                                </div>
                              </div>
                            </div>
                            <span className="text-xs font-medium text-[var(--primary)] shrink-0">
                              {isOpen ? '右侧已展开' : '打开实验'}
                            </span>
                          </button>
                        )
                      })()
                    ) : turn.role === 'demo_artifact' &&
                      (turn.widget?.kind === 'sandbox_demo' || turn.widget?.kind === 'sandbox_video') ? (
                      (() => {
                        const w = turn.widget
                        const isOpen = activeArtifact?.turnId === turn.id
                        return (
                          <button
                            type="button"
                            className={'learn-artifact-chip' + (isOpen ? ' is-open' : '')}
                            onClick={() =>
                              setActiveArtifact(
                                isOpen
                                  ? null
                                  : {
                                      kind: 'sandbox',
                                      turnId: turn.id,
                                      artifact: w.artifact,
                                      problemText: w.brief || session.title,
                                      allowRefine: w.kind === 'sandbox_demo',
                                    },
                              )
                            }
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="learn-artifact-chip-icon">
                                <Film size={16} />
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-medium truncate text-[var(--ink)]">
                                  <MathText text={w.title} />
                                </div>
                                <div className="text-xs muted">
                                  {w.kind === 'sandbox_video' ? '分镜讲解视频与 Manim 脚本' : '可交互动态仿真画板'}
                                </div>
                              </div>
                            </div>
                            <span className="text-xs font-medium text-[var(--primary)] shrink-0">
                              {isOpen ? '右侧已展开' : '打开画板'}
                            </span>
                          </button>
                        )
                      })()
                    ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'demo' ? (
                      <div className="learn-demo-inline">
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
                      <MarkdownMath markdown={streamDelta} streaming />
                      <span
                        aria-hidden="true"
                        className="inline-block ml-1 h-4 w-1.5 align-middle rounded-xs bg-[#2D6A5B] animate-pulse"
                      />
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
              <div className="max-w-[720px] mx-auto mb-2 flex items-center gap-2.5 px-2">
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
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--ink)] text-[var(--surface)] grid place-items-center"
                  >
                    <X size={11} />
                  </button>
                </div>
                <span className="muted text-xs">已粘贴图片，按回车或点击发送即可识图讲解</span>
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
                title="上传图片（或直接 Ctrl+V 粘贴截图）"
                aria-label="上传图片"
              >
                <ImagePlus size={16} />
              </button>
              <button
                type="button"
                className="icon-btn shrink-0"
                disabled={busy}
                onClick={() => setChatSketchOpen(true)}
                title="手绘受力图 / 几何辅助线草图"
                aria-label="手绘草图"
              >
                <PenTool size={15} />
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
                placeholder={activeArtifact ? '追问细节，或 Ctrl+V 贴图…' : '追问细节，或直接 Ctrl+V 粘贴题目/草稿截图…'}
              />
              <ModelSwitcher align="up" compact />
              {busy ? (
                <button
                  type="button"
                  onClick={stopStreaming}
                  className="gpt-send-btn !bg-[var(--ink)] !text-[var(--surface)]"
                  title="停止生成"
                  aria-label="停止生成"
                >
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="gpt-send-btn"
                  disabled={!input.trim() && !chatImg}
                  aria-label="发送"
                >
                  <ArrowUp size={16} />
                </button>
              )}
            </form>
          </div>
        </div>

        {/* Claude Artifacts Right Panel (Native Mafs Math Lab / Native RK4 Physics Lab / CSP Sandbox) */}
        {activeArtifact && (
          <aside className="learn-artifact-pane" aria-label="交互画板">
            {activeArtifact.kind === 'stem_scene' ? (
              <div className="p-4 h-full overflow-y-auto">
                <StemScene
                  key={activeArtifact.turnId}
                  scene={activeArtifact.scene}
                  onClose={() => setActiveArtifact(null)}
                  onObserved={(summary) => void respond({ observation_summary: summary })}
                  onShare={(updatedScene) =>
                    shareArtifact('stem_scene', updatedScene.title, updatedScene, updatedScene.verification)
                  }
                  onVerifyMath={async (expr, params) => {
                    const { data: res } = await api.post<StemVerificationBadge>(
                      '/api/harness/verify-math',
                      {
                        expr,
                        params,
                        domain: activeArtifact.scene.domain,
                      },
                    )
                    return res
                  }}
                />
              </div>
            ) : activeArtifact.kind === 'physics_scene' ? (
              <div className="p-4 h-full overflow-y-auto">
                <PhysicsScene
                  key={activeArtifact.turnId}
                  scene={activeArtifact.scene}
                  onClose={() => setActiveArtifact(null)}
                  onObserved={(summary) => void respond({ observation_summary: summary })}
                  onShare={(updatedScene) =>
                    shareArtifact('physics_scene', updatedScene.title, updatedScene, updatedScene.verification)
                  }
                  onVerifyPhysics={async (modelKind, params) => {
                    const { data: res } = await api.post<PhysicsVerificationBadge>(
                      '/api/harness/verify-physics',
                      {
                        model_kind: modelKind,
                        params,
                      },
                    )
                    return res
                  }}
                />
              </div>
            ) : activeArtifact.kind === 'chemistry_scene' ? (
              <div className="p-4 h-full overflow-y-auto">
                <ChemistryScene
                  key={activeArtifact.turnId}
                  scene={activeArtifact.scene}
                  onClose={() => setActiveArtifact(null)}
                  onObserved={(summary) => void respond({ observation_summary: summary })}
                  onShare={(updatedScene) =>
                    shareArtifact('chemistry_scene', updatedScene.title, updatedScene, updatedScene.verification)
                  }
                  onVerifyChemistry={async (modelKind, payload) => {
                    const { data: res } = await api.post<ChemistryVerificationBadge>(
                      '/api/harness/verify-chemistry',
                      {
                        model_kind: modelKind,
                        params: payload.params,
                        molecule_id: payload.molecule_id,
                      },
                    )
                    return res
                  }}
                />
              </div>
            ) : (
              <SandboxArtifactFrame
                key={activeArtifact.turnId}
                artifact={activeArtifact.artifact}
                problemText={activeArtifact.problemText}
                allowRefine={activeArtifact.allowRefine}
                bare
                onShare={() =>
                  shareArtifact('sandbox_demo', activeArtifact.artifact.title, activeArtifact.artifact, {
                    verified: !!activeArtifact.artifact.verified,
                    label: activeArtifact.artifact.verified ? '沙箱静态校验通过' : '自定义交互仿真',
                  })
                }
                onClose={() => setActiveArtifact(null)}
              />
            )}
          </aside>
        )}
      </div>
      {chatSketchOpen && (
        <DrawingPadModal
          onClose={() => setChatSketchOpen(false)}
          onAttach={(url) => {
            setChatImg(url)
            notify('已附上你的手绘草图，点击发送让 Orrery 点评')
          }}
        />
      )}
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
    widget.role === 'probe'
      ? '摸底探针'
      : widget.role === 'predict'
        ? '先做预判'
        : widget.role === 'transfer'
          ? '迁移检验'
          : '即时检验'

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
            <strong className="muted">你的复述：</strong> <MathText text={answered.text} />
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
        <strong className="text-sm truncate"><MathText text={visual.title} /></strong>
        <button type="button" className="btn text-xs" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起全屏' : '全屏演示'}
        </button>
      </div>
      {visual.summary && <p className="sim-card-summary"><MathText text={visual.summary} /></p>}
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
