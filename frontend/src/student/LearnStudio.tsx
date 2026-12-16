import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelHandle,
} from 'react-resizable-panels'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Compass,
  ExternalLink,
  FileUp,
  Film,
  FlaskConical,
  Globe,
  HelpCircle,
  History,
  ImagePlus,
  Lock,
  MoreHorizontal,
  Orbit,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Plus,
  Share2,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import BrandMark from '../BrandMark'
import {
  FolioTabs,
  OriginPopover,
  SPRING_POPOVER,
  SPRING_TACTILE,
  ScholarCitation,
  SpatialDrawer,
  TAP_PRESS,
  TactileButton,
  useTactileFeedback,
  type FolioTabItem,
} from '../design'
import { getDroppedImageFile, getPastedImageFile, readImageFileAsDataUrl } from '../imagePaste'
import { postSSE } from '../sseClient'
import ThinkingPanel, { type ThinkingLog } from '../ThinkingPanel'
import { MarkdownMath } from '../MarkdownMath'
import ModelSwitcher from '../ModelSwitcher'
import DynamicSimPlayer, { type DynamicVisualResult } from '../DynamicSimPlayer'
import SandboxArtifactFrame, { type SandboxArtifact } from '../SandboxArtifactFrame'
import ChemistryScene, {
  type ChemistrySceneSpec,
  type ChemistryVerificationBadge,
} from '../ChemistryScene'
import DrawingPadModal from '../DrawingPadModal'
import PhysicsScene, { type PhysicsSceneSpec, type PhysicsVerificationBadge } from '../PhysicsScene'
import StemScene, { type StemSceneSpec, type StemVerificationBadge } from '../StemScene'
import { Empty, ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'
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

type ActiveArtifactState =
  | {
      kind: 'sandbox'
      turnId: number
      title: string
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

const subCn: Record<Subject, string> = { math: '数学', physics: '物理', chemistry: '化学' }

const subjectTabs: ReadonlyArray<FolioTabItem<Subject>> = [
  { id: 'physics', label: '物理' },
  { id: 'math', label: '数学' },
  { id: 'chemistry', label: '化学' },
]

interface EditorialSpecimen {
  marker: string
  subject: Subject
  title: string
  preview: string
  prompt: string
}

const curatedSpecimens: EditorialSpecimen[] = [
  {
    marker: '§ 01',
    subject: 'physics',
    title: '带电粒子在组合场中的偏转',
    preview: '初速度 v₀ 垂直进入匀强电场 E 与匀强磁场 B 的临界轨迹与回旋半径',
    prompt:
      '带电粒子以初速度 v0=5m/s 垂直进入匀强电场 E=2N/C 再进入匀强磁场 B=1.2T 的组合场运动',
  },
  {
    marker: '§ 02',
    subject: 'math',
    title: '含参导数零点与切线放缩',
    preview: '讨论 f(x) = a·e^x − x² 的单调区间、极值点迁移与零点个数边界',
    prompt: '含参函数 f(x)=a·e^x - x^2 的单调性、极值与零点个数讨论',
  },
  {
    marker: '§ 03',
    subject: 'chemistry',
    title: '合成氨平衡移动与速率图像',
    preview: '温度、压强与催化剂扰动下 N₂ + 3H₂ ⇌ 2NH₃ 的平衡转化率变化',
    prompt: '可逆反应速率变化、化学平衡建立与温度压强扰动图像',
  },
]

function subscribeViewport(sync: () => void) {
  window.addEventListener('resize', sync)
  return () => window.removeEventListener('resize', sync)
}

function useMinWidth(px: number) {
  return useSyncExternalStore(subscribeViewport, () => window.innerWidth >= px, () => true)
}

function useComposerPlaceholder() {
  return useMinWidth(640) ? '输入问题、粘贴截图或手绘草图…' : '输入问题或上传题目图片…'
}

function ComposerModelMenu() {
  return (
    <OriginPopover
      side="top"
      align="end"
      ariaLabel="模型设置"
      contentClassName="learn-model-menu"
      trigger={
        <button type="button" className="icon-btn shrink-0" title="模型设置" aria-label="模型设置">
          <Sparkles size={16} />
        </button>
      }
    >
      <ModelSwitcher align="up" compact />
    </OriginPopover>
  )
}

function pickRandomGreeting(displayName: string): string {
  const short = (displayName || '').split(/[（(]/)[0].trim()
  const hour = new Date().getHours()
  const timeGreeting =
    hour < 6
      ? short
        ? `夜读片刻，${short}。`
        : '夜深灯暖，想推演哪一题？'
      : hour < 11
        ? short
          ? `早安，${short}。今天想推演哪个问题？`
          : '今天想推演哪个问题？'
        : hour < 14
          ? '午间静读，从一个具体问题开始。'
          : hour < 18
            ? short
              ? `下午好，${short}。翻开手稿，写下疑惑。`
              : '翻开手稿，从一个具体问题开始。'
            : short
              ? `晚上好，${short}。今晚想弄懂什么？`
              : '翻开手稿，从一个具体问题开始。'

  const pool = [
    timeGreeting,
    '今天想推演哪个问题？',
    '翻开手稿，从一个具体问题开始。',
    '哪一道推导卡住了？摊开来一步步拆。',
    '贴一道题，或从一个直觉猜想出发。',
    '准备从哪条定律或几何图像切入？',
  ]

  let last = ''
  try {
    last = sessionStorage.getItem('orrery.lastGreeting') || ''
  } catch {
    /* ignore */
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

function extractVerificationNotes(artifact: ActiveArtifactState | null): {
  verified: boolean
  label: string
  scopeNotice?: string
  checks: { name: string; passed: boolean; detail: string }[]
} | null {
  if (!artifact) return null
  if (
    artifact.kind === 'stem_scene' ||
    artifact.kind === 'physics_scene' ||
    artifact.kind === 'chemistry_scene'
  ) {
    const v = artifact.scene.verification
    if (!v) return null
    return {
      verified: Boolean(v.verified),
      label: v.verified ? '数值与公式校验通过' : '当前参数待重新核验',
      scopeNotice: v.scope_notice,
      checks: Array.isArray(v.checks) ? v.checks : [],
    }
  }
  if (artifact.kind === 'sandbox') {
    return {
      verified: Boolean(artifact.artifact.verified),
      label: artifact.artifact.verified ? '交互模型结构校验通过' : '自定义动态仿真模型',
      scopeNotice: artifact.artifact.notes,
      checks: [],
    }
  }
  return null
}

export default function LearnStudio() {
  const { sessionId } = useParams()
  const id = Number(sessionId)
  if (id > 0) return <ActiveClassroom key={id} sessionId={id} />
  return <FocusedLauncher />
}

/** Layer 1: Calm Archival Cotton-Paper Folio Entry */
function FocusedLauncher() {
  const placeholder = useComposerPlaceholder()
  const navigate = useNavigate()
  const { user, notify } = useWorkspace()
  const feedback = useTactileFeedback()
  const [greeting] = useState(() => pickRandomGreeting(user.display_name))
  const [subject, setSubject] = useState<Subject>('physics')
  const [topic, setTopic] = useState('')
  const [pastedImg, setPastedImg] = useState<string | null>(null)
  const [skipProbe, setSkipProbe] = useState(true)
  const [busy, setBusy] = useState(false)
  const [sketchOpen, setSketchOpen] = useState(false)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrQuestions, setOcrQuestions] = useState<OcrExamQuestion[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const ocrFileRef = useRef<HTMLInputElement>(null)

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
      const { data } = await api.post<{ questions: OcrExamQuestion[]; engine: string }>(
        '/api/harness/ocr-exam',
        fd,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 120000,
        },
      )
      setOcrQuestions(data.questions || [])
      notify(`试卷拆题完成：共识别 ${data.questions?.length || 0} 道题目`)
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
    feedback.click()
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
    <div className="learn-launcher orrery-paper-surface">
      <div className="learn-launcher-inner">
        <header className="learn-folio-header">
          <div className="learn-eyebrow-row">
            <BrandMark size={26} />
            <span className="orrery-section-num">§ 01 · 研习案头</span>
          </div>
          <h1>{greeting}</h1>
        </header>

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
            <div className="flex items-center gap-2.5 pb-2.5 border-b border-[var(--line)]">
              <div className="relative inline-block">
                <img
                  src={pastedImg}
                  alt="已粘贴的题目截图"
                  className="h-16 max-w-[160px] object-cover rounded-md border border-[var(--line-strong)]"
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
              <span className="muted text-xs">已附上题目图像，按回车即可展开分步推演</span>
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
            placeholder={placeholder}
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
              <FolioTabs
                items={subjectTabs}
                value={subject}
                onChange={setSubject}
                variant="pill"
                size="sm"
                accent="indigo"
                layoutId="launcher-subject-tabs"
                ariaLabel="选择学科"
              />

              <span className="learn-tool-sep" aria-hidden="true" />

              <button
                type="button"
                className="learn-tool-btn"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                title="上传题目图片或截图"
              >
                <ImagePlus size={14} />
                <span>识图</span>
              </button>

              <button
                type="button"
                className="learn-tool-btn"
                disabled={busy}
                onClick={() => setSketchOpen(true)}
                title="手绘受力图或几何辅助线"
              >
                <PenTool size={14} />
                <span>手绘草图</span>
              </button>

              <button
                type="button"
                className="learn-tool-btn"
                disabled={busy || ocrBusy}
                onClick={() => ocrFileRef.current?.click()}
                title="上传整页试卷图片或 PDF 拆题"
              >
                <FileUp size={14} />
                <span>{ocrBusy ? '拆卷中…' : '拆卷'}</span>
              </button>

              <button
                type="button"
                className="learn-tool-btn"
                data-active={!skipProbe ? 'true' : undefined}
                aria-pressed={!skipProbe}
                onClick={() => {
                  feedback.toggle(skipProbe)
                  setSkipProbe((v) => !v)
                }}
                title="开启后先做一道直觉预判再进入推导"
              >
                <Sparkles size={13} />
                <span>直觉预判</span>
              </button>
            </div>

            <div className="learn-bar-right">
              <ComposerModelMenu />
              <motion.button
                type="submit"
                className="learn-go-btn"
                disabled={busy || (topic.trim().length < 2 && !pastedImg)}
                aria-label="开始推演"
                title="开始推演"
                whileTap={TAP_PRESS}
                transition={SPRING_TACTILE}
              >
                <ArrowUp size={16} />
              </motion.button>
            </div>
          </div>
        </form>

        {ocrQuestions.length > 0 && (
          <div className="learn-ocr-card space-y-2.5">
            <div className="flex items-center justify-between text-xs muted">
              <span className="orrery-section-num">§ 拆卷结果 · 共 {ocrQuestions.length} 题</span>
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
                  className="learn-ocr-item"
                >
                  <div className="text-xs font-medium text-[var(--indigo)]">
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

        <section className="learn-specimen-grid" aria-label="精选推演标本">
          {curatedSpecimens.map((spec) => (
            <button
              key={spec.marker}
              type="button"
              disabled={busy}
              className="learn-specimen-card"
              onClick={() => void launch(spec.prompt, spec.subject)}
            >
              <div className="learn-specimen-card__meta">
                <span className="orrery-section-num">{spec.marker}</span>
                <span className="learn-specimen-card__sub">{subCn[spec.subject]}</span>
              </div>
              <h2 className="learn-specimen-card__title">{spec.title}</h2>
              <p className="learn-specimen-card__preview">{spec.preview}</p>
            </button>
          ))}
        </section>

        <div className="learn-foot-links">
          <Link to="/textbooks">
            <BookOpen size={13} />
            <span>课本选章精讲</span>
          </Link>
          <Link to="/gallery">
            <Compass size={13} />
            <span>探索科学展馆</span>
          </Link>
          <Link to="/graph">
            <Orbit size={13} />
            <span>个人知识星图</span>
          </Link>
        </div>
      </div>

      {sketchOpen && (
        <DrawingPadModal
          onClose={() => setSketchOpen(false)}
          onAttach={(url) => {
            setPastedImg(url)
            notify('已附上你的手绘草图，按回车即可开始推演')
          }}
        />
      )}
    </div>
  )
}

/** Layer 2 -> 3: Open-Folio Study Session with Resizable Book-Spine Split & Non-Hijacking Scroll */
function ActiveClassroom({ sessionId }: { sessionId: number }) {
  const navigate = useNavigate()
  const { notify } = useWorkspace()
  const feedback = useTactileFeedback()
  const isDesktop = useMinWidth(900)
  const placeholder = useComposerPlaceholder()

  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<SessionDetail>('/api/harness/sessions/' + sessionId)).data,
    [sessionId],
  )

  const [session, setSession] = useState<SessionDetail | null>(null)
  const [recentSessions, setRecentSessions] = useState<
    { id: number; title: string; subject: string }[]
  >([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [sharePopoverOpen, setSharePopoverOpen] = useState(false)
  const [input, setInput] = useState('')
  const [chatImg, setChatImg] = useState<string | null>(null)
  const [chatSketchOpen, setChatSketchOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [liveLog, setLiveLog] = useState<ThinkingLog | null>(null)
  const [streamDelta, setStreamDelta] = useState('')
  const [activeArtifact, setActiveArtifact] = useState<ActiveArtifactState | null>(null)
  const [stageCollapsed, setStageCollapsed] = useState(false)
  const [mobilePane, setMobilePane] = useState<'prose' | 'stage'>('prose')
  const [hasUnseenArtifact, setHasUnseenArtifact] = useState(false)
  const [highlightedTurnId, setHighlightedTurnId] = useState<number | null>(null)
  const [showJumpPill, setShowJumpPill] = useState(false)
  const [lastShare, setLastShare] = useState<{
    url: string
    isPublic: boolean
    version: number
  } | null>(null)
  const [liveStageMeta, setLiveStageMeta] = useState<{
    turnId: number
    verified: boolean
    dirty: boolean
    scopeNotice?: string
    checks: { name: string; passed: boolean; detail: string }[]
  } | null>(null)
  const liveSnapshotRef = useRef<{
    turnId: number
    payload: unknown
    verification: unknown
    title: string
  } | null>(null)

  const feedRef = useRef<HTMLDivElement>(null)
  const chatFileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const autoStartedRef = useRef(false)
  const lastOpenedTurnRef = useRef<number>(0)
  const isNearBottomRef = useRef<boolean>(true)
  const isDraggingSplitRef = useRef<boolean>(false)
  const stagePanelRef = useRef<ImperativePanelHandle | null>(null)

  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current
    if (!el) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    const near = dist < 96
    isNearBottomRef.current = near
    setShowJumpPill(!near && (busy || dist > 200))
  }, [busy])

  const scrollToLatest = useCallback(
    (smooth = true) => {
      const el = feedRef.current
      if (!el) return
      isNearBottomRef.current = true
      setShowJumpPill(false)
      if (smooth && typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      } else {
        el.scrollTop = el.scrollHeight
      }
    },
    [],
  )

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

  // Load recent study sessions when history drawer opens
  useEffect(() => {
    if (!historyOpen) return
    let live = true
    api
      .get<{ id: number; title: string; subject: string }[]>('/api/harness/sessions')
      .then((res) => {
        if (live && Array.isArray(res.data)) setRecentSessions(res.data.slice(0, 16))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [historyOpen])

  // Non-intrusive arrival of new interactive instruments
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
    if (!latestArt || latestArt.id === lastOpenedTurnRef.current) return

    let nextArtifact: ActiveArtifactState | null = null
    if (latestArt.widget?.kind === 'stem_scene') {
      nextArtifact = {
        kind: 'stem_scene',
        turnId: latestArt.id,
        title: latestArt.widget.title,
        scene: latestArt.widget.scene,
      }
    } else if (latestArt.widget?.kind === 'physics_scene') {
      nextArtifact = {
        kind: 'physics_scene',
        turnId: latestArt.id,
        title: latestArt.widget.title,
        scene: latestArt.widget.scene,
      }
    } else if (latestArt.widget?.kind === 'chemistry_scene') {
      nextArtifact = {
        kind: 'chemistry_scene',
        turnId: latestArt.id,
        title: latestArt.widget.title,
        scene: latestArt.widget.scene,
      }
    } else if (
      latestArt.widget?.kind === 'sandbox_demo' ||
      latestArt.widget?.kind === 'sandbox_video'
    ) {
      nextArtifact = {
        kind: 'sandbox',
        turnId: latestArt.id,
        title: latestArt.widget.title,
        artifact: latestArt.widget.artifact,
        problemText: latestArt.widget.brief || session.title,
        allowRefine: latestArt.widget.kind === 'sandbox_demo',
      }
    }

    if (!nextArtifact) return
    lastOpenedTurnRef.current = latestArt.id
    setHighlightedTurnId(latestArt.id)

    if (!isDraggingSplitRef.current) {
      setActiveArtifact(nextArtifact)
      if (isDesktop) {
        setStageCollapsed(false)
        window.requestAnimationFrame(() => {
          stagePanelRef.current?.expand()
        })
      } else if (mobilePane === 'prose') {
        // Non-intrusive on tablet/mobile: let student finish reading and highlight the stage tab
        setHasUnseenArtifact(true)
      }
    }

    const clearHighlight = window.setTimeout(() => {
      setHighlightedTurnId((curr) => (curr === latestArt.id ? null : curr))
    }, 3200)
    return () => window.clearTimeout(clearHighlight)
  }, [session?.turns, session?.title, isDesktop, mobilePane])

  // Live 0.1s stopwatch while streaming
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

  // Abort SSE stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  // Auto-trigger initial run after defer_run navigation
  useEffect(() => {
    if (!session || autoStartedRef.current || busy) return
    const ts = session.turns || []
    if (ts.length > 0 && ts.every((t) => t.role === 'user')) {
      autoStartedRef.current = true
      void respond({ initial_run: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.turns?.length])

  // Non-hijacking smart streaming auto-follow: ONLY follow when user is near bottom (<96px)
  useEffect(() => {
    const el = feedRef.current
    if (!el) return
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight
    } else if (busy) {
      setShowJumpPill(true)
    }
  }, [
    session?.turns?.length,
    busy,
    liveLog?.steps.length,
    liveLog?.thoughtText.length,
    streamDelta.length,
  ])

  function stopStreaming() {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setLiveLog((prev) => (prev ? { ...prev, running: false } : null))
    notify('已停止当前推演')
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

    if (payload.message || payload.answer || payload.image_data_url) {
      isNearBottomRef.current = true
      setShowJumpPill(false)
    }
    if (payload.message) setInput('')
    if (payload.image_data_url) setChatImg(null)

    try {
      await postSSE(
        `/api/harness/sessions/${sessionId}/stream`,
        payload as Record<string, unknown>,
        {
          signal: ctrl.signal,
          onEvent: (ev, evData) => {
            if (ev === 'ping') {
              const srvSec = typeof evData.elapsed_s === 'number' ? evData.elapsed_s : null
              if (srvSec !== null) {
                setLiveLog((prev) =>
                  prev && prev.running
                    ? { ...prev, elapsedSec: Math.max(prev.elapsedSec, srvSec) }
                    : prev,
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
                const label = String(evData.label || '推演中…')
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
                setLiveLog((prev) =>
                  prev ? { ...prev, thoughtText: prev.thoughtText + delta } : prev,
                )
              }
            } else if (ev === 'delta') {
              const delta = String(evData.delta || '')
              if (delta) setStreamDelta((prev) => prev + delta)
            } else if (ev === 'session') {
              setSession(evData as unknown as SessionDetail)
              setStreamDelta('')
            } else if (ev === 'error') {
              notify(String(evData.message || '推演失败'), 'error')
            }
          },
        },
      )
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

  /** P0 Explicit Private vs Public Share Flow (defaults strictly to private link) */
  async function shareArtifact(
    artifactKind: 'stem_scene' | 'physics_scene' | 'chemistry_scene' | 'sandbox_demo',
    title: string,
    payload: unknown,
    verification?: unknown,
    opts?: { isPublicGallery?: boolean },
  ) {
    if (!session) return
    const isPublic = opts?.isPublicGallery ?? false
    try {
      const { data } = await api.post<{ slug: string; share_url: string; version: number }>(
        '/api/shares',
        {
          subject: session.subject,
          artifact_kind: artifactKind,
          title,
          payload,
          verification: verification ?? null,
          source_session_id: session.id,
          is_public_gallery: isPublic,
        },
      )
      const fullUrl = `${window.location.origin}${data.share_url}`
      setLastShare({ url: data.share_url, isPublic, version: data.version })
      setSharePopoverOpen(false)
      let copied = false
      try {
        await navigator.clipboard.writeText(fullUrl)
        copied = true
      } catch {
        copied = false
      }
      if (isPublic) {
        notify(
          copied
            ? `已公开发布至科学展馆（v${data.version}）并复制链接`
            : `已公开发布至科学展馆（v${data.version}）：${fullUrl}`,
        )
      } else {
        notify(
          copied
            ? `已复制私密分享链接（仅持链接可见 · v${data.version}）`
            : `已生成私密分享链接（v${data.version}）：${fullUrl}`,
        )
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
      notify(`已将本节关键概念（${res.added_nodes} 个节点 · ${res.added_edges} 条关联）收入个人星图`)
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setExtracting(false)
    }
  }

  async function removeSession() {
    setMoreOpen(false)
    if (!confirm('确认删除这页研习手稿？')) return
    try {
      await api.delete(`/api/harness/sessions/${sessionId}`)
      navigate('/learn')
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  function openOrToggleArtifact(next: ActiveArtifactState) {
    feedback.click()
    const isSame = activeArtifact?.turnId === next.turnId
    if (isDesktop) {
      if (isSame && !stageCollapsed) {
        stagePanelRef.current?.collapse()
        setStageCollapsed(true)
      } else {
        setActiveArtifact(next)
        setStageCollapsed(false)
        window.requestAnimationFrame(() => {
          stagePanelRef.current?.expand()
        })
      }
    } else {
      setActiveArtifact(next)
      setHasUnseenArtifact(false)
      setMobilePane('stage')
    }
  }

  function collapseStagePreserveState() {
    feedback.click()
    if (isDesktop) {
      stagePanelRef.current?.collapse()
      setStageCollapsed(true)
    } else {
      setMobilePane('prose')
    }
  }

  function expandStagePreserveState() {
    feedback.click()
    if (isDesktop) {
      setStageCollapsed(false)
      stagePanelRef.current?.expand()
    } else {
      setHasUnseenArtifact(false)
      setMobilePane('stage')
    }
  }

  function triggerStageShare(isPublicGallery: boolean) {
    if (!activeArtifact) return
    const live =
      liveSnapshotRef.current && liveSnapshotRef.current.turnId === activeArtifact.turnId
        ? liveSnapshotRef.current
        : null
    if (activeArtifact.kind === 'stem_scene') {
      void shareArtifact(
        'stem_scene',
        live?.title ?? activeArtifact.scene.title,
        live?.payload ?? activeArtifact.scene,
        live?.verification ?? activeArtifact.scene.verification,
        { isPublicGallery },
      )
    } else if (activeArtifact.kind === 'physics_scene') {
      void shareArtifact(
        'physics_scene',
        live?.title ?? activeArtifact.scene.title,
        live?.payload ?? activeArtifact.scene,
        live?.verification ?? activeArtifact.scene.verification,
        { isPublicGallery },
      )
    } else if (activeArtifact.kind === 'chemistry_scene') {
      void shareArtifact(
        'chemistry_scene',
        live?.title ?? activeArtifact.scene.title,
        live?.payload ?? activeArtifact.scene,
        live?.verification ?? activeArtifact.scene.verification,
        { isPublicGallery },
      )
    } else {
      void shareArtifact(
        'sandbox_demo',
        activeArtifact.artifact.title,
        activeArtifact.artifact,
        {
          verified: !!activeArtifact.artifact.verified,
          label: activeArtifact.artifact.verified ? '模型结构校验通过' : '自定义动态仿真',
        },
        { isPublicGallery },
      )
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
  const baseVerification = extractVerificationNotes(activeArtifact)
  const activeVerification =
    activeArtifact && liveStageMeta && liveStageMeta.turnId === activeArtifact.turnId
      ? {
          verified: liveStageMeta.verified && !liveStageMeta.dirty,
          label: liveStageMeta.dirty
            ? '参数已调整 · 待重新核验'
            : liveStageMeta.verified
              ? '数值与公式校验通过'
              : '当前参数待核验',
          scopeNotice: liveStageMeta.scopeNotice ?? baseVerification?.scopeNotice,
          checks: liveStageMeta.checks.length ? liveStageMeta.checks : (baseVerification?.checks ?? []),
        }
      : baseVerification

  const mobileTabs: ReadonlyArray<FolioTabItem<'prose' | 'stage'>> = [
    { id: 'prose', label: '书稿讲解' },
    {
      id: 'stage',
      label: '交互仪器',
      badge: hasUnseenArtifact ? '新' : undefined,
    },
  ]

  const readingColumn = (
    <div className="learn-chat-pane">
      <div className="learn-feed" ref={feedRef} onScroll={handleFeedScroll}>
        <div className="learn-feed-inner">
          <header className="learn-lesson-title">
            <div className="learn-lesson-title__eyebrow">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="orrery-section-num">§ {subCn[session.subject]}</span>
                <span className="text-xs muted">· 分步推演</span>
                {activeVerification && (
                  <ScholarCitation
                    marker={activeVerification.verified ? '§ 校验' : '§ 注'}
                    variant={activeVerification.verified ? 'emerald' : 'brass'}
                    title={activeVerification.label}
                    quote={
                      activeVerification.scopeNotice ||
                      '交互仪器参数变化时将实时重算物理/化学/数学曲线。'
                    }
                    source="Orrery 科学内核"
                    location={activeVerification.verified ? '已核验' : '待核验'}
                    note={
                      activeVerification.checks.length > 0
                        ? activeVerification.checks
                            .slice(0, 3)
                            .map((c) => `${c.passed ? '✓' : '·'} ${c.name}`)
                            .join(' · ')
                        : undefined
                    }
                  />
                )}
              </div>

              {session.evidence && (
                <div className="learn-evidence-strip" aria-label="推演阶段">
                  {(
                    [
                      ['predict', '预判'],
                      ['observe', '观察'],
                      ['explain', '解释'],
                      ['transfer', '迁移'],
                    ] as const
                  ).map(([key, label]) => {
                    const done = session.evidence?.stages_done?.[key]
                    const verified = key === 'transfer' && session.evidence?.transfer_passed
                    return (
                      <span
                        key={key}
                        className={
                          'learn-evidence-step' +
                          (verified ? ' is-verified' : done ? ' is-done' : '')
                        }
                      >
                        {verified ? '✓' : done ? '·' : ''}
                        {label}
                      </span>
                    )
                  })}
                </div>
              )}
            </div>

            <h1>
              <MathText text={session.title} />
            </h1>
          </header>

          {turns.map((turn, idx) => {
            const prevPhase = idx > 0 ? turns[idx - 1].phase : null
            const showDivider = prevPhase && prevPhase !== turn.phase
            return (
              <div key={turn.id} className="learn-turn-wrap">
                {showDivider && (
                  <div className="learn-phase-divider">
                    <span>
                      {turn.phase === 'teaching'
                        ? '直觉预判完成 · 进入分步推演'
                        : turn.phase === 'completed'
                          ? '本节推演已完成 · 可随时收入个人星图'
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
                          alt="提交的题目图片"
                          className="max-h-56 max-w-full rounded-md mb-2 border border-[var(--line)] block"
                        />
                      )}
                      <MathText text={turn.content_md} />
                    </div>
                  </div>
                ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'stem_scene' ? (
                  (() => {
                    const w = turn.widget
                    const isOpen = activeArtifact?.turnId === turn.id && !stageCollapsed
                    const ok = !!w.scene?.verification?.verified
                    const isFresh = highlightedTurnId === turn.id
                    return (
                      <div className="learn-artifact-chip-wrap">
                        <motion.button
                          type="button"
                          className={
                            'learn-artifact-chip' +
                            (isOpen ? ' is-open' : '') +
                            (isFresh ? ' is-fresh' : '')
                          }
                          whileTap={TAP_PRESS}
                          transition={SPRING_TACTILE}
                          onClick={() =>
                            openOrToggleArtifact({
                              kind: 'stem_scene',
                              turnId: turn.id,
                              title: w.title,
                              scene: w.scene,
                            })
                          }
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="learn-artifact-chip-icon">
                              <FlaskConical size={16} />
                            </span>
                            <div className="min-w-0 text-left">
                              <div className="text-sm font-medium truncate text-[var(--ink)] font-serif">
                                <MathText text={w.title} />
                              </div>
                              <div className="text-xs muted">
                                交互数学仪器 · {ok ? '符号演算已校验' : '可实时调参检验'}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-medium text-[var(--indigo)] shrink-0">
                            {isOpen ? '已展开' : '打开仪器'}
                          </span>
                        </motion.button>
                      </div>
                    )
                  })()
                ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'physics_scene' ? (
                  (() => {
                    const w = turn.widget
                    const isOpen = activeArtifact?.turnId === turn.id && !stageCollapsed
                    const ok = !!w.scene?.verification?.verified
                    const isFresh = highlightedTurnId === turn.id
                    return (
                      <div className="learn-artifact-chip-wrap">
                        <motion.button
                          type="button"
                          className={
                            'learn-artifact-chip' +
                            (isOpen ? ' is-open' : '') +
                            (isFresh ? ' is-fresh' : '')
                          }
                          whileTap={TAP_PRESS}
                          transition={SPRING_TACTILE}
                          onClick={() =>
                            openOrToggleArtifact({
                              kind: 'physics_scene',
                              turnId: turn.id,
                              title: w.title,
                              scene: w.scene,
                            })
                          }
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="learn-artifact-chip-icon">
                              <FlaskConical size={16} />
                            </span>
                            <div className="min-w-0 text-left">
                              <div className="text-sm font-medium truncate text-[var(--ink)] font-serif">
                                <MathText text={w.title} />
                              </div>
                              <div className="text-xs muted">
                                交互物理仪器 · {ok ? '守恒量已校验' : '可实时调参检验'}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-medium text-[var(--indigo)] shrink-0">
                            {isOpen ? '已展开' : '打开仪器'}
                          </span>
                        </motion.button>
                      </div>
                    )
                  })()
                ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'chemistry_scene' ? (
                  (() => {
                    const w = turn.widget
                    const isOpen = activeArtifact?.turnId === turn.id && !stageCollapsed
                    const ok = !!w.scene?.verification?.verified
                    const isFresh = highlightedTurnId === turn.id
                    return (
                      <div className="learn-artifact-chip-wrap">
                        <motion.button
                          type="button"
                          className={
                            'learn-artifact-chip' +
                            (isOpen ? ' is-open' : '') +
                            (isFresh ? ' is-fresh' : '')
                          }
                          whileTap={TAP_PRESS}
                          transition={SPRING_TACTILE}
                          onClick={() =>
                            openOrToggleArtifact({
                              kind: 'chemistry_scene',
                              turnId: turn.id,
                              title: w.title,
                              scene: w.scene,
                            })
                          }
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="learn-artifact-chip-icon">
                              <FlaskConical size={16} />
                            </span>
                            <div className="min-w-0 text-left">
                              <div className="text-sm font-medium truncate text-[var(--ink)] font-serif">
                                <MathText text={w.title} />
                              </div>
                              <div className="text-xs muted">
                                交互化学仪器 · {ok ? '化学计量与平衡已校验' : '可实时调参检验'}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-medium text-[var(--indigo)] shrink-0">
                            {isOpen ? '已展开' : '打开仪器'}
                          </span>
                        </motion.button>
                      </div>
                    )
                  })()
                ) : turn.role === 'demo_artifact' &&
                  (turn.widget?.kind === 'sandbox_demo' ||
                    turn.widget?.kind === 'sandbox_video') ? (
                  (() => {
                    const w = turn.widget
                    const isOpen = activeArtifact?.turnId === turn.id && !stageCollapsed
                    const isFresh = highlightedTurnId === turn.id
                    return (
                      <div className="learn-artifact-chip-wrap">
                        <motion.button
                          type="button"
                          className={
                            'learn-artifact-chip' +
                            (isOpen ? ' is-open' : '') +
                            (isFresh ? ' is-fresh' : '')
                          }
                          whileTap={TAP_PRESS}
                          transition={SPRING_TACTILE}
                          onClick={() =>
                            openOrToggleArtifact({
                              kind: 'sandbox',
                              turnId: turn.id,
                              title: w.title,
                              artifact: w.artifact,
                              problemText: w.brief || session.title,
                              allowRefine: w.kind === 'sandbox_demo',
                            })
                          }
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="learn-artifact-chip-icon">
                              <Film size={16} />
                            </span>
                            <div className="min-w-0 text-left">
                              <div className="text-sm font-medium truncate text-[var(--ink)] font-serif">
                                <MathText text={w.title} />
                              </div>
                              <div className="text-xs muted">
                                {w.kind === 'sandbox_video'
                                  ? '分镜讲解视频与动画脚本'
                                  : '可交互动态仿真画板'}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-medium text-[var(--indigo)] shrink-0">
                            {isOpen ? '已展开' : '打开画板'}
                          </span>
                        </motion.button>
                      </div>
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
                          void respond({
                            answer: { turn_id: turn.id, choice_id: choiceId, thinking },
                          })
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
                  <span aria-hidden="true" className="learn-stream-cursor" />
                </article>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Non-Hijacking Floating Spring Pill when user scrolled up */}
      <div className="learn-jump-wrap">
        <AnimatePresence>
          {showJumpPill && (
            <motion.button
              type="button"
              className="learn-jump-pill"
              initial={{ opacity: 0, y: 12, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.94 }}
              transition={SPRING_POPOVER}
              whileTap={TAP_PRESS}
              onClick={() => {
                feedback.click()
                scrollToLatest(true)
              }}
            >
              {busy && <span className="learn-jump-pill__dot" aria-hidden="true" />}
              <ArrowDown size={13} />
              <span>回到最新推演</span>
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Calm Bottom Composer */}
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
                className="h-14 max-w-[140px] object-cover rounded-md border border-[var(--line-strong)]"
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
            <span className="muted text-xs">已附上图像，回车或点击发送即可继续推演</span>
          </div>
        )}

        <form
          className="learn-composer"
          onSubmit={(e) => {
            e.preventDefault()
            if (input.trim() || chatImg) {
              feedback.click()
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
            title="上传图片"
            aria-label="上传图片"
          >
            <ImagePlus size={16} />
          </button>
          <button
            type="button"
            className="icon-btn shrink-0"
            disabled={busy}
            onClick={() => setChatSketchOpen(true)}
            title="手绘受力图 / 几何草图"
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
            placeholder={placeholder}
          />
          <ComposerModelMenu />
          {busy ? (
            <button
              type="button"
              onClick={stopStreaming}
              className="gpt-send-btn is-stop"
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
  )

  const instrumentStage = activeArtifact ? (
    <aside className="learn-artifact-pane" aria-label="交互仪器工作台">
      <div className="learn-stage-bar">
        <div className="learn-stage-bar__title">
          <span className="orrery-section-num">§ 仪器</span>
          <strong className="font-serif text-[14px] truncate text-[var(--ink)]">
            <MathText text={activeArtifact.title} />
          </strong>
          {activeVerification && (
            <ScholarCitation
              marker={activeVerification.verified ? '已核验' : '边界注'}
              variant={activeVerification.verified ? 'emerald' : 'brass'}
              title={activeVerification.label}
              quote={
                activeVerification.scopeNotice ||
                '所有曲线与数值由科学求解器实时计算，未作视觉平滑失真。'
              }
              source="科学校验记录"
              side="bottom"
              align="start"
            />
          )}
        </div>

        <div className="learn-stage-bar__actions">
          {/* P0 Explicit Private vs Public Share Popover */}
          <OriginPopover
            open={sharePopoverOpen}
            onOpenChange={setSharePopoverOpen}
            side="bottom"
            align="end"
            sideOffset={8}
            contentClassName="learn-share-pop"
            ariaLabel="选择分享范围"
            trigger={
              <TactileButton variant="outline" size="xs" iconLeft={<Share2 size={13} />}>
                分享实验
              </TactileButton>
            }
          >
            <div className="px-2 pt-1 pb-2 text-[11.5px] font-serif text-[var(--muted)] border-b border-[var(--line)] mb-1">
              § 选择分享可见范围
            </div>
            <button
              type="button"
              className="learn-share-option"
              onClick={() => triggerStageShare(false)}
            >
              <Lock size={15} className="text-[var(--indigo)] shrink-0 mt-0.5" />
              <div>
                <strong>复制私密分享链接（默认）</strong>
                <span>仅持有该链接的人可打开互动复现，不会公开展示</span>
              </div>
            </button>
            <button
              type="button"
              className="learn-share-option"
              onClick={() => triggerStageShare(true)}
            >
              <Globe size={15} className="text-[var(--vermilion)] shrink-0 mt-0.5" />
              <div>
                <strong>公开发布至科学展馆</strong>
                <span>收录进「探索 · 科学展馆」，供其他同学浏览与复刻</span>
              </div>
            </button>
          </OriginPopover>

          <TactileButton
            variant="ghost"
            size="xs"
            iconLeft={<PanelRightClose size={14} />}
            onClick={collapseStagePreserveState}
            title={isDesktop ? '收起仪器面板（保留当前参数状态）' : '返回书稿讲解'}
          >
            {isDesktop ? '收起' : '书稿'}
          </TactileButton>
        </div>
      </div>

      {lastShare && (
        <div className="learn-share-banner">
          <span className="truncate">
            {lastShare.isPublic ? '已公开至展馆' : '私密链接已生成'} · v{lastShare.version}
          </span>
          <Link
            to={lastShare.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium underline underline-offset-2 shrink-0"
          >
            <span>打开标本页</span>
            <ExternalLink size={12} />
          </Link>
        </div>
      )}

      <div className="learn-stage-body">
        {activeArtifact.kind === 'stem_scene' ? (
          <StemScene
            key={activeArtifact.turnId}
            scene={activeArtifact.scene}
            onClose={collapseStagePreserveState}
            onObserved={(summary) => void respond({ observation_summary: summary })}
            onStateChange={(st) => {
              liveSnapshotRef.current = {
                turnId: activeArtifact.turnId,
                title: st.scene.title,
                payload: st.scene,
                verification: st.verification,
              }
              setLiveStageMeta({
                turnId: activeArtifact.turnId,
                verified: Boolean(st.verification?.verified),
                dirty: Boolean(st.dirty),
                scopeNotice: st.verification?.scope_notice,
                checks: Array.isArray(st.verification?.checks) ? st.verification.checks : [],
              })
            }}
            onShare={(updatedScene, opts?: { isPublicGallery?: boolean }) =>
              shareArtifact(
                'stem_scene',
                updatedScene.title,
                updatedScene,
                updatedScene.verification,
                opts,
              )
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
        ) : activeArtifact.kind === 'physics_scene' ? (
          <PhysicsScene
            key={activeArtifact.turnId}
            scene={activeArtifact.scene}
            onClose={collapseStagePreserveState}
            onObserved={(summary) => void respond({ observation_summary: summary })}
            onStateChange={(st) => {
              liveSnapshotRef.current = {
                turnId: activeArtifact.turnId,
                title: st.scene.title,
                payload: st.scene,
                verification: st.verification,
              }
              setLiveStageMeta({
                turnId: activeArtifact.turnId,
                verified: Boolean(st.verification?.verified),
                dirty: Boolean(st.dirty),
                scopeNotice: st.verification?.scope_notice,
                checks: Array.isArray(st.verification?.checks) ? st.verification.checks : [],
              })
            }}
            onShare={(updatedScene, opts?: { isPublicGallery?: boolean }) =>
              shareArtifact(
                'physics_scene',
                updatedScene.title,
                updatedScene,
                updatedScene.verification,
                opts,
              )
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
        ) : activeArtifact.kind === 'chemistry_scene' ? (
          <ChemistryScene
            key={activeArtifact.turnId}
            scene={activeArtifact.scene}
            onClose={collapseStagePreserveState}
            onObserved={(summary) => void respond({ observation_summary: summary })}
            onStateChange={(st) => {
              liveSnapshotRef.current = {
                turnId: activeArtifact.turnId,
                title: st.scene.title,
                payload: st.scene,
                verification: st.verification,
              }
              setLiveStageMeta({
                turnId: activeArtifact.turnId,
                verified: Boolean(st.verification?.verified),
                dirty: Boolean(st.dirty),
                scopeNotice: st.verification?.scope_notice,
                checks: Array.isArray(st.verification?.checks) ? st.verification.checks : [],
              })
            }}
            onShare={(updatedScene, opts?: { isPublicGallery?: boolean }) =>
              shareArtifact(
                'chemistry_scene',
                updatedScene.title,
                updatedScene,
                updatedScene.verification,
                opts,
              )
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
        ) : (
          <SandboxArtifactFrame
            key={activeArtifact.turnId}
            artifact={activeArtifact.artifact}
            problemText={activeArtifact.problemText}
            allowRefine={activeArtifact.allowRefine}
            bare
            onShare={() =>
              shareArtifact(
                'sandbox_demo',
                activeArtifact.artifact.title,
                activeArtifact.artifact,
                {
                  verified: !!activeArtifact.artifact.verified,
                  label: activeArtifact.artifact.verified ? '模型结构校验通过' : '自定义动态仿真',
                },
                { isPublicGallery: false },
              )
            }
            onClose={collapseStagePreserveState}
          />
        )}
      </div>
    </aside>
  ) : null

  return (
    <div className="learn-room">
      <header className="learn-topbar">
        <div className="learn-topbar__left">
          <button
            type="button"
            className="learn-top-btn"
            onClick={() => navigate('/learn')}
            title="开启新探究"
          >
            <ArrowLeft size={15} />
            <span className="hidden sm:inline">返回案头</span>
          </button>

          <button
            type="button"
            className="learn-top-btn"
            onClick={() => {
              feedback.thunk()
              setHistoryOpen(true)
            }}
            title="打开最近研习手稿"
          >
            <History size={15} />
            <span className="hidden md:inline">历史手稿</span>
          </button>
        </div>

        {/* Center Step Breadcrumb via OriginPopover (Esc / outside-click handled natively) */}
        <OriginPopover
          open={planOpen}
          onOpenChange={setPlanOpen}
          side="bottom"
          align="center"
          sideOffset={8}
          contentClassName="learn-plan-pop"
          ariaLabel="本节推演路线图"
          trigger={
            <button
              type="button"
              className="learn-progress-pill"
              disabled={nodes.length === 0}
              title="查看推演步骤"
            >
              <span className="orrery-section-num">§</span>
              <span className="truncate">
                {session.phase === 'probing' ? (
                  '直觉预判'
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
              {nodes.length > 0 && <ChevronDown size={13} className="text-[var(--muted)] shrink-0" />}
            </button>
          }
        >
          <div className="learn-plan-head">
            <strong className="font-serif text-[var(--ink)]">推演路线图</strong>
            <span className="orrery-tabular">
              {masteredCount}/{nodes.length} 已掌握
            </span>
          </div>
          <ol className="learn-plan-steps">
            {nodes.map((n, i) => (
              <li key={n.id} className={'is-' + n.status}>
                {n.status === 'mastered' ? (
                  <CheckCircle2 size={15} className="text-[var(--emerald)] shrink-0 mt-0.5" />
                ) : n.status === 'current' ? (
                  <Sparkles size={15} className="text-[var(--vermilion)] shrink-0 mt-0.5" />
                ) : (
                  <Circle size={14} className="text-[var(--muted)] opacity-50 shrink-0 mt-0.5" />
                )}
                <span>
                  {i + 1}. <MathText text={n.title} />
                </span>
              </li>
            ))}
          </ol>
        </OriginPopover>

        <div className="learn-topbar__right">
          {isDesktop && activeArtifact && stageCollapsed && (
            <TactileButton
              variant="outline"
              size="xs"
              iconLeft={<PanelRightOpen size={14} />}
              onClick={expandStagePreserveState}
            >
              展开仪器
            </TactileButton>
          )}

          <TactileButton
            variant="outline"
            size="xs"
            disabled={busy}
            iconLeft={<Film size={14} />}
            onClick={() =>
              void respond({
                message: '请为当前这一步生成动态交互过程演示',
                request_demo: true,
              })
            }
            title="为当前步骤生成交互动态演示"
          >
            <span className="hidden sm:inline">动态演示</span>
          </TactileButton>

          <OriginPopover
            open={moreOpen}
            onOpenChange={setMoreOpen}
            side="bottom"
            align="end"
            sideOffset={8}
            contentClassName="learn-menu-pop"
            ariaLabel="更多研习工具"
            trigger={
              <button type="button" className="icon-btn" aria-label="更多工具">
                <MoreHorizontal size={17} />
              </button>
            }
          >
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMoreOpen(false)
                void respond({
                  message: '请为当前内容生成分镜讲解视频与动画脚本',
                  request_video: true,
                })
              }}
            >
              <Film size={14} />
              <span>生成分镜讲解视频</span>
            </button>
            <button type="button" onClick={() => void extractToGraph()} disabled={extracting}>
              <Orbit size={14} />
              <span>{extracting ? '正在收入星图…' : '收入个人星图'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false)
                navigate('/learn')
              }}
            >
              <Plus size={14} />
              <span>开启新探究</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false)
                navigate('/graph')
              }}
            >
              <Orbit size={14} />
              <span>前往知识星图</span>
            </button>
            <div className="h-px my-1 mx-2 bg-[var(--line)]" />
            <button type="button" className="is-danger" onClick={() => void removeSession()}>
              <Trash2 size={14} />
              <span>删除本页手稿</span>
            </button>
          </OriginPopover>
        </div>
      </header>

      {/* Tablet / Mobile (<1024px) State-Preserving Folio Switcher */}
      {!isDesktop && activeArtifact && (
        <div className="learn-mobile-switcher">
          <FolioTabs
            items={mobileTabs}
            value={mobilePane}
            onChange={(next) => {
              setMobilePane(next)
              if (next === 'stage') setHasUnseenArtifact(false)
            }}
            variant="pill"
            size="sm"
            accent="vermilion"
            layoutId="mobile-folio-stage-tabs"
            ariaLabel="切换书稿讲解与交互仪器"
          />
        </div>
      )}

      {/* Keep both panels mounted so viewport changes preserve local instrument state. */}
      <div className="learn-workspace">
        {activeArtifact ? (
          <PanelGroup
            direction="horizontal"
            autoSaveId="orrery-study-split"
            className={isDesktop ? 'learn-split-group' : 'learn-split-group is-stacked'}
          >
            <Panel
              id="folio-reading"
              order={1}
              defaultSize={48}
              minSize={30}
              maxSize={100}
              className={`learn-panel-col${!isDesktop && mobilePane !== 'prose' ? ' is-inactive' : ''}`}
            >
              {readingColumn}
            </Panel>

            <PanelResizeHandle
              disabled={!isDesktop}
              className={'learn-spine-handle' + (stageCollapsed ? ' is-collapsed' : '')}
              hitAreaMargins={{ coarse: 16, fine: 6 }}
              onDragging={(dragging) => {
                isDraggingSplitRef.current = dragging
              }}
            >
              <div className="learn-spine-handle__dot" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            </PanelResizeHandle>

            <Panel
              ref={stagePanelRef}
              id="folio-stage"
              order={2}
              defaultSize={52}
              minSize={30}
              maxSize={70}
              collapsible
              collapsedSize={0}
              onCollapse={() => setStageCollapsed(true)}
              onExpand={() => setStageCollapsed(false)}
              className={`learn-panel-col${!isDesktop && mobilePane !== 'stage' ? ' is-inactive' : ''}`}
            >
              {instrumentStage}
            </Panel>
          </PanelGroup>
        ) : (
          readingColumn
        )}
      </div>

      {/* Recent Study Sessions Drawer */}
      <SpatialDrawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        direction="left"
        sectionMarker="§ 研习档案"
        title="最近研习手稿"
        description="点击任意一页即可回到原推导步骤与交互仪器"
      >
        {recentSessions.length === 0 ? (
          <Empty title="暂无更多手稿" description="新的学科探究都会自动保存在这里。" />
        ) : (
          <div className="orrery-session-list">
            {recentSessions.map((s) => (
              <button
                key={s.id}
                type="button"
                className={'orrery-session-row' + (s.id === sessionId ? ' is-active' : '')}
                onClick={() => {
                  feedback.click()
                  setHistoryOpen(false)
                  navigate(`/learn/${s.id}`)
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <BookOpen size={14} className="text-[var(--muted)] shrink-0" />
                  <span className="truncate text-[13.5px]">
                    <MathText text={s.title} />
                  </span>
                </div>
                <span className="badge shrink-0">{subCn[s.subject as Subject] || s.subject}</span>
              </button>
            ))}
          </div>
        )}
      </SpatialDrawer>

      {chatSketchOpen && (
        <DrawingPadModal
          onClose={() => setChatSketchOpen(false)}
          onAttach={(url) => {
            setChatImg(url)
            notify('已附上你的手绘草图，点击发送即可继续推演')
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
      ? '直觉预判'
      : widget.role === 'predict'
        ? '先做预判'
        : widget.role === 'transfer'
          ? '迁移检验'
          : '即时检验'

  return (
    <div className={'learn-card' + (answered ? ' is-done' : '')}>
      <div className="learn-card-head">
        <span className="orrery-section-num">§ {roleLabel}</span>
        {answered && (
          <span className={answered.is_correct ? 'badge teal' : 'badge amber'}>
            {answered.is_dont_know
              ? '已标记待搭建'
              : answered.is_correct
                ? '判断准确'
                : '发现切入点'}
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
                'learn-opt' + (isChosen ? ' is-picked' : '') + (isRight ? ' is-right' : '')
              }
              onClick={() => setPicked(opt.id)}
            >
              <span className="learn-opt-key">{opt.id.toUpperCase()}</span>
              <span className="flex-1 text-left">
                <MathText text={opt.label} />
              </span>
              {isRight && <Check size={15} className="text-[var(--emerald)] shrink-0" />}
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
            <span>我还不太确定（直接从直觉带我推导）</span>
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
              placeholder="可选：写一句你的判断依据，方便针对性推演…"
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
          <TactileButton
            variant="primary"
            size="sm"
            disabled={!picked || busy}
            onClick={() => onAnswer(picked, thinking)}
          >
            提交并继续
          </TactileButton>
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
        <span className="orrery-section-num">§ 口述复盘</span>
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
            placeholder="用你自己的话写 1~2 句，提交后对照核心推导标准…"
          />
          <div className="row justify-end">
            <TactileButton
              variant="primary"
              size="sm"
              disabled={text.trim().length < 2 || busy}
              onClick={() => onAnswer(text.trim())}
            >
              提交理解并继续
            </TactileButton>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="rounded-md bg-[var(--surface-2)] border border-[var(--line)] p-3 text-xs">
            <strong className="muted">你的复述：</strong>
            <MathText text={answered.text} />
          </div>
          <div className="learn-card-explain">
            <strong>核心标准：</strong>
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
        <strong className="text-sm font-serif truncate">
          <MathText text={visual.title} />
        </strong>
        <button type="button" className="btn text-xs" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起全屏' : '全屏演示'}
        </button>
      </div>
      {visual.summary && (
        <p className="sim-card-summary">
          <MathText text={visual.summary} />
        </p>
      )}
      <iframe
        title={visual.title}
        className="sim-iframe"
        sandbox="allow-scripts allow-downloads"
        srcDoc={visual.html}
      />
    </div>
  )
}

export { DynamicSimPlayer }
