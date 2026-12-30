import LearningAtlas from './LearningAtlas'
import { SciencePlate } from '../design/SciencePlate'
import {
  useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState,
  useSyncExternalStore, type Ref,
} from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelHandle,
} from 'react-resizable-panels'
import {
  ClipboardList,
  Users,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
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
  MessageCircleQuestion,
  Orbit,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PenTool,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Share2,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import {
  ConfirmDialog,
  FolioTabs,
  OriginPopover,
  SPRING_POPOVER,
  SPRING_TACTILE,
  ScholarCitation,
  TAP_PRESS,
  TactileButton,
  useTactileFeedback,
  type CommandPaletteItem,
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
  type ChemistrySceneLiveState,
  type ChemistrySceneSpec,
  type ChemistryVerificationBadge,
} from '../ChemistryScene'
import DrawingPadModal from '../DrawingPadModal'
import PhysicsScene, { type PhysicsSceneLiveState, type PhysicsSceneSpec, type PhysicsVerificationBadge } from '../PhysicsScene'
import StemScene, { type StemSceneLiveState, type StemSceneSpec, type StemVerificationBadge } from '../StemScene'
import { ErrorNotice, Loading, MathText, plainMathLabel, useLoad, useWorkspace } from '../ui'
import { isUnconfiguredModelTurn } from '../taskStatus'
import { openingState, openingVaultChoice } from './openingRecovery'
import { isSubject, type DraftSlot, type LearnDraft, type LearnSubject as Subject } from './learnDraft'
import { ocrRequest, reviewIds, submissionTopic, TOPIC_LIMIT, type ReviewSubmission } from './learnQuestion'
import TodayPrescriptionStrip from '../personal/TodayPrescriptionStrip'
import MemoryCandidateBanner from '../personal/MemoryCandidateBanner'
import type {
  LearnerProfileOut,
  PersonalMemoryOut,
  PersonalVaultChunkOut,
  PersonalVaultItemDetailOut,
  TurnCitationOut,
  VaultItemKind,
  VaultStatsOut,
} from '../personal/types'
import './learn.css'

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

interface OcrRow extends OcrExamQuestion {
  request?: ReturnType<typeof ocrRequest>
  error?: string
  editing?: boolean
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
  citations?: TurnCitationOut[]
  mode: string
  created_at: string
}

export type TurnItem = LearningTurnOut

interface SessionDetail {
  id: number
  title: string
  subject: Subject
  mode: string
  phase: 'probing' | 'planning' | 'teaching' | 'completed'
  textbook_id: number | null
  chapter_index: number | null
  plan: {
    nodes: PlanNode[]
    edges: { from: string; to: string }[]
    share_source?: { author_name: string; slug: string; version: number }
  }
  current_node_id: string
  extracted_at: string | null
  evidence?: EvidenceSummary
  turns?: LearningTurnOut[]
  memory_candidates?: PersonalMemoryOut[]
  updated_at: string
}

interface AttachedVaultRef {
  itemId: string
  chunkId?: string
  title: string
  kind: VaultItemKind
  subject: Subject | null
  locatorLabel: string
  excerpt: string
  deepLink: string
}

interface ClassroomNavState {
  planItemId?: string
  initialVaultActive?: boolean
  vaultPaused?: boolean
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
          <SlidersHorizontal size={16} />
        </button>
      }
    >
      <ModelSwitcher align="up" compact />
    </OriginPopover>
  )
}

const VAULT_KIND_LABEL: Record<VaultItemKind | 'memory', string> = {
  document: '私有资料',
  note: '个人笔记',
  wrong: '错题档案',
  card: '记忆闪卡',
  concept: '知识图谱',
  experiment: '实验记录',
  lesson: '学习记录',
  memory: '学习画像记忆',
  textbook_excerpt: '教材摘录',
}

function buildVaultLocator(
  sectionTitle: string | null,
  pageStart: number | null,
  pageEnd: number | null,
  kind: VaultItemKind,
): string {
  const parts: string[] = []
  if (sectionTitle?.trim()) parts.push(sectionTitle.trim())
  if (pageStart != null) {
    parts.push(
      pageEnd != null && pageEnd > pageStart
        ? `第 ${pageStart}–${pageEnd} 页`
        : `第 ${pageStart} 页`,
    )
  }
  return parts.length > 0 ? parts.join(' · ') : VAULT_KIND_LABEL[kind]
}

function citationVariant(c: TurnCitationOut): 'vermilion' | 'brass' | 'indigo' {
  if (c.kind === 'wrong') return 'vermilion'
  if (c.kind === 'memory') {
    const hay = `${c.locator_label || ''} ${c.title || ''}`.toLowerCase()
    if (hay.includes('misconception') || hay.includes('易错') || hay.includes('误区')) {
      return 'vermilion'
    }
    return 'indigo'
  }
  return 'brass'
}

function citationSourceLabel(c: TurnCitationOut): string {
  const base = VAULT_KIND_LABEL[c.kind] ?? '个人资料库'
  if (c.subject && isSubject(c.subject)) return `${base} · ${subCn[c.subject]}`
  return base
}

function extractCitationsPayload(evData: Record<string, unknown>): TurnCitationOut[] {
  const candidate = Array.isArray(evData)
    ? evData
    : Array.isArray(evData.citations)
      ? evData.citations
      : Array.isArray(evData.items)
        ? evData.items
        : Array.isArray(evData.value)
          ? evData.value
          : []
  return candidate.filter(
    (item): item is TurnCitationOut =>
      Boolean(item) && typeof item === 'object' && typeof (item as TurnCitationOut).title === 'string',
  )
}

function extractMemoryCandidatesPayload(evData: Record<string, unknown>): PersonalMemoryOut[] {
  const raw = Array.isArray(evData)
    ? evData
    : Array.isArray(evData.candidates)
      ? evData.candidates
      : Array.isArray(evData.memory_candidates)
        ? evData.memory_candidates
        : Array.isArray(evData.value)
          ? evData.value
          : evData.candidate && typeof evData.candidate === 'object'
            ? [evData.candidate]
            : typeof evData.id === 'string' && typeof evData.content === 'string'
              ? [evData]
              : []
  return raw.filter(
    (item): item is PersonalMemoryOut =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as PersonalMemoryOut).id === 'string' &&
      typeof (item as PersonalMemoryOut).content === 'string' &&
      (item as PersonalMemoryOut).status === 'candidate',
  )
}

function sanitizeVaultExcerptPreview(raw: string): string {
  if (!raw) return ''
  let s = raw
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/(?:^|\s)#{1,6}\s+/g, ' ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/`/g, '')
    .replace(/\[第\s*\d+\s*页\]\s*/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (s.length > 180) s = s.slice(0, 180).trimEnd() + '…'
  const ddParts = s.split('$$')
  if (ddParts.length % 2 === 0) {
    s = ddParts.slice(0, -1).join('$$').trimEnd() + '…'
  }
  const withoutDd = s.replace(/\$\$[\s\S]*?\$\$/g, '')
  if (((withoutDd.match(/(?<!\\)\$/g) || []).length % 2) === 1) {
    const lastIdx = s.lastIndexOf('$')
    if (lastIdx >= 0) s = s.slice(0, lastIdx).trimEnd() + '…'
  }
  return s
}

function usePersonalVaultControl(initialPaused = false) {
  const { user, notify } = useWorkspace()
  const feedback = useTactileFeedback()
  const [profile, setProfile] = useState<LearnerProfileOut | null>(null)
  const [stats, setStats] = useState<VaultStatsOut | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [pausedForTurn, setPausedForTurn] = useState(initialPaused)
  const [saving, setSaving] = useState(false)

  const refreshStats = useCallback(async (signal?: AbortSignal) => {
    try {
      const { data } = await api.get<VaultStatsOut>('/api/vault/stats', {
        timeout: 6000,
        signal,
      })
      if (!signal?.aborted && data && typeof data.total_items === 'number') {
        setStats(data)
      }
    } catch {
      // Silent graceful degradation
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    setLoaded(false)
    Promise.allSettled([
      api.get<LearnerProfileOut>('/api/personal/profile', {
        timeout: 4500,
        signal: ctrl.signal,
      }),
      api.get<VaultStatsOut>('/api/vault/stats', {
        timeout: 4500,
        signal: ctrl.signal,
      }),
    ]).then(([profRes, statsRes]) => {
      if (ctrl.signal.aborted) return
      if (profRes.status === 'fulfilled' && profRes.value.data) {
        setProfile(profRes.value.data)
      }
      if (statsRes.status === 'fulfilled' && statsRes.value.data) {
        setStats(statsRes.value.data)
      }
      setLoaded(true)
    })
    return () => ctrl.abort()
  }, [user.id])

  const enableVault = useCallback(async () => {
    if (saving) return false
    feedback.toggle(true)
    setSaving(true)
    try {
      const { data } = await api.patch<LearnerProfileOut>(
        '/api/personal/profile',
        { vault_context_enabled: true },
        { timeout: 10000 },
      )
      setProfile(data)
      setPausedForTurn(false)
      void refreshStats()
      notify('已开启个人库联动，后续讲解将标注个人库引用来源')
      return true
    } catch (e) {
      notify(errorMessage(e), 'error')
      return false
    } finally {
      setSaving(false)
    }
  }, [feedback, notify, refreshStats, saving])

  const disableVault = useCallback(async () => {
    if (saving) return false
    feedback.toggle(false)
    setSaving(true)
    try {
      const { data } = await api.patch<LearnerProfileOut>(
        '/api/personal/profile',
        { vault_context_enabled: false },
        { timeout: 10000 },
      )
      setProfile(data)
      setPausedForTurn(false)
      notify('已关闭个人库全局联动')
      return true
    } catch (e) {
      notify(errorMessage(e), 'error')
      return false
    } finally {
      setSaving(false)
    }
  }, [feedback, notify, saving])

  const togglePauseForTurn = useCallback(() => {
    setPausedForTurn((prev) => {
      const next = !prev
      feedback.toggle(!next)
      notify(next ? '已为当前推演暂停个人库联动' : '已恢复当前推演的个人库联动')
      return next
    })
  }, [feedback, notify])

  const resetPauseForTurn = useCallback(() => {
    setPausedForTurn(false)
  }, [])

  const vaultEnabled = Boolean(profile?.vault_context_enabled)
  const vaultActive = vaultEnabled && !pausedForTurn

  return {
    profile,
    stats,
    loaded,
    saving,
    vaultEnabled,
    pausedForTurn,
    vaultActive,
    enableVault,
    disableVault,
    togglePauseForTurn,
    resetPauseForTurn,
    refreshStats,
  }
}

function VaultComposerToggle({
  vault,
  compact = false,
  disabled = false,
}: {
  vault: ReturnType<typeof usePersonalVaultControl>
  compact?: boolean
  disabled?: boolean
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  const triggerLabel = vault.vaultEnabled
    ? vault.pausedForTurn
      ? '本轮已暂停'
      : '已关联个人库'
    : '关联个人库'

  const triggerTitle = vault.vaultEnabled
    ? vault.pausedForTurn
      ? '个人库联动本轮已暂停（点击恢复或管理）'
      : '已关联个人知识库与确认记忆（点击查看详情或暂停）'
    : '开启个人库联动，让 AI 导师结合你的笔记、错题与资料回答'

  const triggerClass = compact
    ? [
        'learn-vault-pill',
        'is-compact',
        vault.vaultActive ? 'is-linked' : vault.pausedForTurn ? 'is-paused' : 'is-unlinked',
      ].join(' ')
    : [
        'learn-tool-btn',
        'learn-vault-pill',
        vault.vaultActive ? 'is-linked' : vault.pausedForTurn ? 'is-paused' : 'is-unlinked',
      ].join(' ')

  return (
    <OriginPopover
      open={open}
      onOpenChange={setOpen}
      side={compact ? 'top' : 'bottom'}
      align={compact ? 'end' : 'start'}
      sideOffset={8}
      ariaLabel="个人知识库联动设置"
      contentClassName="learn-vault-pop"
      trigger={
        <button
          type="button"
          className={triggerClass}
          disabled={disabled}
          title={triggerTitle}
          aria-label={triggerLabel}
        >
          {vault.vaultEnabled ? (
            <span
              className={'learn-vault-dot' + (vault.pausedForTurn ? ' is-paused' : '')}
              aria-hidden="true"
            />
          ) : (
            <BookMarked size={13} className="shrink-0" />
          )}
          <span className="learn-vault-pill__label">{triggerLabel}</span>
        </button>
      }
    >
      {vault.vaultEnabled ? (
        <div className="learn-vault-pop__body">
          <div className="learn-vault-pop__head">
            <span className="orrery-section-num">个人库联动</span>
            <span className={'learn-vault-status' + (vault.pausedForTurn ? ' is-paused' : '')}>
              {vault.pausedForTurn ? '本轮已暂停' : '生效中'}
            </span>
          </div>

          {vault.stats && (
            <div className="learn-vault-pop__stats orrery-tabular">
              <span>已确认记忆 {vault.stats.active_memories} 条</span>
              <span aria-hidden="true">·</span>
              <span>资料条目 {vault.stats.total_items} 份</span>
              {vault.stats.candidate_memories > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[var(--vermilion)]">
                    待确认 {vault.stats.candidate_memories} 条
                  </span>
                </>
              )}
            </div>
          )}

          <p className="learn-vault-pop__desc">
            讲解时会按需检索你授权的笔记、错题与资料，并在回答下方标注来源；新记忆仍需你逐条确认。
          </p>

          <div className="learn-vault-pop__actions">
            <TactileButton
              variant="outline"
              size="xs"
              iconLeft={vault.pausedForTurn ? <Play size={12} /> : <Pause size={12} />}
              onClick={() => {
                vault.togglePauseForTurn()
                setOpen(false)
              }}
            >
              {vault.pausedForTurn ? '恢复本轮关联' : '本轮暂停关联'}
            </TactileButton>

            <button
              type="button"
              className="learn-vault-pop__link"
              onClick={() => {
                setOpen(false)
                navigate('/me/vault')
              }}
            >
              <span>个人资料库</span>
              <ArrowUpRight size={12} />
            </button>
          </div>

          <div className="learn-vault-pop__foot">
            <button
              type="button"
              className="learn-vault-pop__disable"
              disabled={vault.saving}
              onClick={async () => {
                const ok = await vault.disableVault()
                if (ok) setOpen(false)
              }}
            >
              关闭全局联动
            </button>
          </div>
        </div>
      ) : (
        <div className="learn-vault-pop__body">
          <div className="learn-vault-pop__head">
            <span className="orrery-section-num">个人库联动</span>
            <span className="learn-vault-status is-paused">未开启</span>
          </div>

          <p className="learn-vault-pop__desc">
            开启后，AI 导师会在讲解时检索你授权的个人笔记、错题与资料，并在回答中标注来源；新记忆仍需你逐条确认。
          </p>

          <div className="learn-vault-pop__actions">
            <TactileButton
              variant="primary"
              size="sm"
              loading={vault.saving}
              onClick={async () => {
                const ok = await vault.enableVault()
                if (ok) setOpen(false)
              }}
            >
              开启个人库联动
            </TactileButton>

            <button
              type="button"
              className="learn-vault-pop__link"
              onClick={() => {
                setOpen(false)
                navigate('/me/vault')
              }}
            >
              <span>个人资料库</span>
              <ArrowUpRight size={12} />
            </button>
          </div>
        </div>
      )}
    </OriginPopover>
  )
}

function TurnCitationsRow({ citations }: { citations: TurnCitationOut[] }) {
  const navigate = useNavigate()
  if (!citations.length) return null

  return (
    <div className="learn-turn-citations" aria-label="个人库引用来源">
      <span className="learn-turn-citations__lead">引用来源</span>
      <div className="learn-turn-citations__chips">
        {citations.map((c, idx) => {
          const isMemory = c.kind === 'memory'
          const marker = isMemory ? '记忆' : '个人库'
          const sourceLabel = citationSourceLabel(c)
          return (
            <ScholarCitation
              key={c.id || `${c.turn_id}-${idx}`}
              marker={marker}
              variant={citationVariant(c)}
              title={plainMathLabel(c.title || sourceLabel)}
              source={sourceLabel}
              location={c.locator_label || undefined}
              quote={c.quote ? <MathText text={c.quote} /> : undefined}
              side="top"
              align="start"
            >
              {c.deep_link && (
                <div className="learn-citation-slip-foot">
                  <button
                    type="button"
                    className="learn-citation-open-btn"
                    onClick={() => navigate(c.deep_link)}
                  >
                    <span>打开原件</span>
                    <ArrowUpRight size={13} />
                  </button>
                </div>
              )}
            </ScholarCitation>
          )
        })}
      </div>
    </div>
  )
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

type LiveScene = ChemistrySceneLiveState | PhysicsSceneLiveState | StemSceneLiveState
type LessonCommands = { commandsRef?: Ref<CommandPaletteItem[]> }

function turnArtifact(turn: LearningTurnOut, topic: string): ActiveArtifactState | null {
  const widget = turn.widget
  if (turn.role !== 'demo_artifact' || !widget) return null
  const turnId = turn.id
  switch (widget.kind) {
    case 'stem_scene':
    case 'physics_scene':
    case 'chemistry_scene':
      return { ...widget, turnId }
    case 'sandbox_demo':
    case 'sandbox_video':
      return {
        kind: 'sandbox', turnId, title: widget.title, artifact: widget.artifact,
        problemText: widget.brief || topic, allowRefine: widget.kind === 'sandbox_demo',
      }
    default:
      return null
  }
}

// Match only the two historical opening templates. Preserve any appended prose,
// inline code and fenced blocks verbatim, including in a copied lesson.
function forkIntroduction(turns: LearningTurnOut[]) {
  const opening = turns.find((turn) => turn.role === 'assistant' && turn.mode === 'share_fork')
  if (!opening) return null
  const source = opening.content_md.match(
    /^已从\s*\*\*([^\r\n]+?)\*\*\s*分享的实验(?:卡片|手稿)（v(\d+)，\s*`?\/share\/[\w-]+`?）复刻至你的(?:专属讲堂|书房)。/,
  )
  if (!source) return null
  const tail = opening.content_md.slice(source[0].length).replace(
    /^\s*现在可以[^\r\n。`]*(?:记录当前|POE-T)[^\r\n。`]*。/,
    '',
  )
  const lab = turns.find((t) => t.widget?.kind === 'chemistry_scene')?.widget
  const question = lab?.kind === 'chemistry_scene' && lab.scene.model_kind === 'equilibrium_shift'
    ? '保持温度和压强不变，只提高催化剂倍率。你预计达到平衡所需的时间和平衡转化率会怎样变化？试着用两组读数检验你的猜想。'
    : '先观察初始状态，再试着只改变一个条件。哪些地方发生了变化？哪些保持不变？'
  return { id: opening.id, author_name: source[1], version: Number(source[2]), text: question + tail }
}

export default function LearnStudio({ commandsRef }: LessonCommands) {
  const { sessionId } = useParams()
  const { search } = useLocation()
  const { study } = useWorkspace()
  const scope = study?.drafts.scope ?? 'offline'
  const id = Number(sessionId)
  if (id > 0) return <ActiveClassroom key={scope + id} sessionId={id} commandsRef={commandsRef} />
  const params = new URLSearchParams(search)
  if (params.has('review_submission') || params.has('review_answer') || params.has('review_wrong')) {
    return <ReviewLauncher key={scope + search} search={search} />
  }
  const subject = params.get('subject')
  return (
    <FocusedLauncher
      key={scope + search}
      initialTopic={params.get('q')?.trim() ?? ''}
      initialSubject={isSubject(subject) ? subject : 'physics'}
      hasExplicitSubject={isSubject(subject)}
      scan={params.get('intent') === 'scan'}
      planItemId={params.get('plan_item')?.trim() ?? ''}
      vaultItemId={params.get('vault_item')?.trim() ?? ''}
      vaultChunkId={params.get('vault_chunk')?.trim() ?? ''}
    />
  )
}

function ReviewLauncher({ search }: { search: string }) {
  const { user, study } = useWorkspace()
  const [wrong] = useState(() => study?.wrongReview)
  const params = new URLSearchParams(search)
  const wrongId = params.get('review_wrong')
  useEffect(() => {
    if (wrong && study?.wrongReview === wrong) delete study.wrongReview
  }, [study, wrong])
  const { data, error, loading, reload } = useLoad(async () => {
    if (wrongId !== null) {
      if (!wrong || String(wrong.id) !== wrongId || params.getAll('review_wrong').length !== 1 ||
        params.has('review_submission') || params.has('review_answer')) {
        throw new Error('错题内容已失效，请从错题本重新打开。')
      }
      return wrong
    }
    const ids = reviewIds(params)
    const { data } = await api.get<ReviewSubmission>('/api/submissions/' + ids.submission)
    const topic = submissionTopic(data, ids, user.id)
    if (!isSubject(data.subject)) throw new Error('无法确认答卷学科，请返回答卷核对。')
    return { topic, subject: data.subject }
  }, [search, user.id])
  if (loading) return <Loading />
  if (error || !data) return (
    <div className="mx-auto max-w-lg space-y-4 p-6">
      <ErrorNotice error={error || '未找到题目'} retry={wrongId === null ? reload : undefined} />
      <Link className="btn" to={wrongId === null ? '/exams?tab=history' : '/me/review?kind=wrong'}>
        {wrongId === null ? '返回答卷记录' : '返回错题本'}
      </Link>
    </div>
  )
  return <FocusedLauncher initialTopic={data.topic} initialSubject={data.subject} hasExplicitSubject />
}

function useComposerDraft(slot: DraftSlot | null, text = '', subject: Subject = 'physics') {
  const { study } = useWorkspace()
  const store = study?.drafts
  const [draft, setDraft] = useState(() => {
    const saved = slot !== null && store?.read(slot)
    return {
      ...(saved || { text, subject, image: null, missingImage: false, skipProbe: true }),
      restored: Boolean(saved),
    }
  })
  const previous = useRef(draft)
  const imageRead = useRef(0)
  useLayoutEffect(() => {
    // Mounting (including Strict Mode replay) must not renew the expiry.
    if (slot !== null && previous.current !== draft) store?.save(slot, draft)
    previous.current = draft
  }, [draft, store, slot])

  function change(patch: Partial<LearnDraft>) {
    setDraft(prev => ({ ...prev, ...patch, restored: false }))
  }
  function discard() {
    imageRead.current++
    if (slot !== null) store?.remove(slot)
    change({ text: '', image: null, missingImage: false })
  }
  function setImage(image: string | null) {
    imageRead.current++
    change({ image, missingImage: false })
  }
  async function attach(file: File | null) {
    if (!file) return
    const read = ++imageRead.current
    const url = await readImageFileAsDataUrl(file)
    if (imageRead.current === read) setImage(url)
  }
  return { ...draft, change, discard, setImage, attach }
}

function DraftNotice({ draft, busy, onDiscard, followUp = false }: {
  draft: ReturnType<typeof useComposerDraft>
  busy: boolean
  onDiscard: () => void
  followUp?: boolean
}) {
  if (!draft.text.trim() && !draft.image && !draft.missingImage) return null
  return (
    <div className="atlas-restored learn-draft">
      <span role="status">
        {draft.restored && (followUp ? '已恢复未发送的追问 · ' : '已恢复未发送的问题 · ')}
        {draft.missingImage
          ? '刷新后图片未保留，请重新附图'
          : draft.image ? '图片仅留在内存，刷新后需重新附图' : '文字仅在此标签页保留 30 分钟'}
      </span>
      <button type="button" disabled={busy} onClick={onDiscard}>清空草稿</button>
    </div>
  )
}

function FocusedLauncher({
  initialTopic,
  initialSubject,
  hasExplicitSubject,
  scan = false,
  planItemId = '',
  vaultItemId = '',
  vaultChunkId = '',
}: {
  initialTopic: string
  initialSubject: Subject
  hasExplicitSubject: boolean
  scan?: boolean
  planItemId?: string
  vaultItemId?: string
  vaultChunkId?: string
}) {
  const placeholder = useComposerPlaceholder()
  const navigate = useNavigate()
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const { notify, history } = useWorkspace()
  const hasVaultParam = Boolean(vaultChunkId || vaultItemId)
  const home = !initialTopic && !hasVaultParam && !planItemId && !hasExplicitSubject
  const draft = useComposerDraft(home ? 'home' : null, initialTopic, initialSubject)
  const { text: topic, image: pastedImg, subject, skipProbe, setImage: setPastedImg } = draft
  const setTopic = (text: string) => draft.change({ text })
  const setSubject = (subject: Subject) => draft.change({ subject })
  const feedback = useTactileFeedback()
  const vault = usePersonalVaultControl()
  const [attachedVaultRef, setAttachedVaultRef] = useState<AttachedVaultRef | null>(null)
  const [vaultRefReady, setVaultRefReady] = useState(!hasVaultParam)
  const [busy, setBusy] = useState(false)
  const [sketchOpen, setSketchOpen] = useState(false)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrQuestions, setOcrQuestions] = useState<OcrRow[]>([])
  const [openingRow, setOpeningRow] = useState<number | null>(null)
  const [ocrCollapsed, setOcrCollapsed] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const ocrFileRef = useRef<HTMLInputElement>(null)
  const launchRequest = useRef<AbortController | null>(null)
  const autoLaunchedRef = useRef(false)
  const topicLength = Array.from(topic.trim()).length
  const tooLong = topicLength > TOPIC_LIMIT

  // Unconditional unmount abort cleanup for in-flight launch requests
  useLayoutEffect(() => {
    return () => {
      launchRequest.current?.abort()
    }
  }, [])

  // Deep-link reference from Personal Vault (?vault_item=...&vault_chunk=...)
  useEffect(() => {
    if (!vaultChunkId && !vaultItemId) {
      setAttachedVaultRef(null)
      setVaultRefReady(true)
      return
    }
    setVaultRefReady(false)
    const ctrl = new AbortController()
    let active = true

    async function loadVaultRef() {
      let refObj: AttachedVaultRef | null = null

      try {
        if (vaultChunkId) {
          try {
            const { data } = await api.get<PersonalVaultChunkOut>(
              `/api/vault/chunks/${encodeURIComponent(vaultChunkId)}`,
              { timeout: 10000, signal: ctrl.signal },
            )
            if (data && data.item_id) {
              refObj = {
                itemId: data.item_id,
                chunkId: data.id,
                title: data.item_title,
                kind: data.item_kind,
                subject: isSubject(data.subject) ? data.subject : null,
                locatorLabel: buildVaultLocator(
                  data.section_title,
                  data.page_start,
                  data.page_end,
                  data.item_kind,
                ),
                excerpt: (data.text || '').trim(),
                deepLink: `/me/vault?item=${encodeURIComponent(data.item_id)}&chunk=${encodeURIComponent(data.id)}`,
              }
            }
          } catch {
            // Fall through to item fetch if available
          }
        }

        if (!refObj && vaultItemId && !ctrl.signal.aborted) {
          try {
            const { data } = await api.get<PersonalVaultItemDetailOut>(
              `/api/vault/items/${encodeURIComponent(vaultItemId)}`,
              { timeout: 10000, signal: ctrl.signal },
            )
            if (data && data.id) {
              const firstChunk = Array.isArray(data.chunks) ? data.chunks[0] : undefined
              refObj = {
                itemId: data.id,
                chunkId: firstChunk?.id,
                title: data.title,
                kind: data.kind,
                subject: isSubject(data.subject) ? data.subject : null,
                locatorLabel: buildVaultLocator(
                  firstChunk?.section_title ?? null,
                  firstChunk?.page_start ?? null,
                  firstChunk?.page_end ?? null,
                  data.kind,
                ),
                excerpt: (firstChunk?.text || data.snippet || '').trim(),
                deepLink: `/me/vault?item=${encodeURIComponent(data.id)}`,
              }
            }
          } catch {
            // Silent degradation when backend is unavailable
          }
        }

        if (!active || ctrl.signal.aborted) return
        if (refObj) {
          setAttachedVaultRef(refObj)
          if (!hasExplicitSubject && refObj.subject) {
            setSubject(refObj.subject)
          }
          if (!initialTopic) {
            const cleanTitle = plainMathLabel(refObj.title)
            const loc = refObj.locatorLabel ? `（${refObj.locatorLabel}）` : ''
            const starter = `请结合我引用的个人资料《${cleanTitle}》${loc}，带我梳理核心思路并分步推演`
            if (!promptRef.current?.value.trim()) setTopic(starter)
          }
        }
      } finally {
        if (active && !ctrl.signal.aborted) {
          setVaultRefReady(true)
        }
      }
    }

    void loadVaultRef()
    return () => {
      active = false
      ctrl.abort()
    }
  }, [hasExplicitSubject, initialTopic, vaultChunkId, vaultItemId])

  useEffect(() => {
    if (initialTopic.length < 2 || initialTopic !== topic || tooLong || pastedImg ||
      !vault.loaded || !vaultRefReady || autoLaunchedRef.current) return
    // Defer one tick so Strict Mode's initial cleanup never creates a second lesson.
    const timer = window.setTimeout(() => {
      if (autoLaunchedRef.current) return
      void launch('auto')
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTopic, topic, tooLong, pastedImg, subject, vault.loaded, vaultRefReady, attachedVaultRef])

  async function attachFile(file: File | null) {
    if (!file || busy) return
    autoLaunchedRef.current = true
    try {
      await draft.attach(file)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  async function runExamOcr(file: File | null) {
    if (!file || ocrBusy || busy) return
    autoLaunchedRef.current = true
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
          timeout: 0,
        },
      )
      setOcrQuestions((data.questions || []).map(({ index, subject, title, question_md, formulas }) =>
        ({ index, subject, title, question_md, formulas })))
      setOcrCollapsed(false)
      notify(`试卷拆题完成：共识别 ${data.questions?.length || 0} 道题目`)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setOcrBusy(false)
    }
  }

  function updateRow(row: OcrRow, patch: Partial<OcrRow>) {
    setOcrQuestions(rows => rows.map(q => q.index === row.index ? { ...q, ...patch } : q))
  }

  async function launch(source: 'auto' | 'editor' | OcrRow = 'editor') {
    if (launchRequest.current) return
    const row = typeof source === 'object' ? source : null
    const split = row && (row.request ?? ocrRequest(row, skipProbe))
    const ref = attachedVaultRef
    const body = split ?? {
      topic: topicLength < 2 && ref ? `结合《${plainMathLabel(ref.title)}》展开分步推演` : topic.trim(),
      subject,
      mode: 'teach',
      skip_probe: skipProbe,
      defer_run: true,
      image_data_url: pastedImg || undefined,
      use_personal_vault: vault.vaultActive || Boolean(ref),
      ...(planItemId ? { plan_item_id: planItemId } : {}),
      ...(ref ? {
        vault_item_id: ref.itemId,
        vault_chunk_id: ref.chunkId || undefined,
        vault_excerpt: ref.excerpt?.slice(0, 600) || undefined,
      } : {}),
    }
    const length = Array.from(body.topic).length
    if (length > TOPIC_LIMIT || (length < 2 && (row || !pastedImg))) {
      const error = length > TOPIC_LIMIT
        ? `题目超过 ${TOPIC_LIMIT} 字，未发送。请精简后再试。`
        : '题目不足 2 字，请核对内容。'
      if (row) updateRow(row, { editing: true })
      else notify(error, 'error')
      return
    }
    autoLaunchedRef.current = true
    if (row && split) {
      updateRow(row, { request: split, error: undefined, editing: false })
      setOpeningRow(row.index)
    }
    const request = new AbortController()
    launchRequest.current = request
    if (source !== 'auto') feedback.click()
    setBusy(true)
    try {
      const { data } = await api.post<SessionDetail>(
        '/api/harness/sessions', body,
        { timeout: 30000, signal: request.signal },
      )
      if (!request.signal.aborted) {
        if (!Number.isSafeInteger(data?.id) || data.id <= 0) throw new Error('未收到有效的课堂编号，请重试。')
        const navState: ClassroomNavState = {
          planItemId: row ? undefined : planItemId || undefined,
          initialVaultActive: body.use_personal_vault,
          vaultPaused: row ? false : vault.pausedForTurn,
        }
        if (!row) draft.discard()
        navigate('/learn/' + data.id, {
          replace: !row && Boolean(initialTopic),
          state: navState,
        })
      }
    } catch (e) {
      if (!request.signal.aborted) {
        if (row) updateRow(row, { error: errorMessage(e) })
        else notify(errorMessage(e), 'error')
      }
    } finally {
      launchRequest.current = null
      if (!request.signal.aborted) {
        setBusy(false)
        setOpeningRow(null)
      }
    }
  }

  return (
    <div className="learn-launcher orrery-paper-surface">
      <div className="learn-launcher-inner">
        <section className="desk-spread">
        <div className="desk-question">
        <header className="learn-folio-header atlas-header">
          <h1>{busy && initialTopic ? '正在打开讲解…' : scan ? '拍下题目，或粘贴一张截图' : '今天想弄懂什么？'}</h1>
          <button type="button" className="atlas-history" onClick={history?.open}>
            最近课堂 <ArrowUpRight size={16} />
          </button>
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
          {home && (
            <DraftNotice draft={draft} busy={busy} onDiscard={() => {
              draft.discard()
              promptRef.current?.focus()
            }} />
          )}
          {tooLong && (
            <p className="learn-length-warning" role="alert">
              共 {topicLength} 字，超过开课上限 {TOPIC_LIMIT} 字。内容已完整保留，尚未发送，请精简后再开始推演。
            </p>
          )}
          {attachedVaultRef && (
            <div className="learn-vault-ref-chip" role="note" aria-label="已引用个人资料">
              <div className="learn-vault-ref-chip__head">
                <span className="orrery-section-num learn-vault-ref-chip__title">
                  引用个人资料：<MathText text={attachedVaultRef.title} />
                </span>
                {attachedVaultRef.locatorLabel && (
                  <span className="learn-vault-ref-chip__loc">
                    {attachedVaultRef.locatorLabel}
                  </span>
                )}
                <div className="learn-vault-ref-chip__tools">
                  <Link to={attachedVaultRef.deepLink} className="learn-vault-ref-chip__open">
                    <span>打开原件</span>
                    <ArrowUpRight size={12} />
                  </Link>
                  <button
                    type="button"
                    className="learn-vault-ref-chip__close"
                    aria-label="移除个人资料引用"
                    disabled={busy}
                    onClick={() => setAttachedVaultRef(null)}
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
              {attachedVaultRef.excerpt && (
                <p className="learn-vault-ref-chip__excerpt">
                  <MathText text={sanitizeVaultExcerptPreview(attachedVaultRef.excerpt)} />
                </p>
              )}
            </div>
          )}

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
                  disabled={busy}
                  aria-label="移除图片"
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--ink)] text-[var(--surface)] grid place-items-center"
                >
                  <X size={11} />
                </button>
              </div>
              <span className="muted text-[13px]">已附上题目图片，按回车即可开始分步讲解</span>
            </div>
          )}

          <textarea
            autoFocus={scan && !initialTopic}
            ref={promptRef}
            aria-label="学习问题"
            rows={tooLong ? 9 : 2}
            aria-invalid={tooLong}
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
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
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
                onChange={value => { if (!busy) setSubject(value) }}
                variant="pill"
                size="sm"
                accent="indigo"
                layoutId="launcher-subject-tabs"
                ariaLabel="选择学科"
              />
            </div>
            <div className="desk-tools">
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
                disabled={busy}
                onClick={() => {
                  feedback.toggle(skipProbe)
                  draft.change({ skipProbe: !skipProbe })
                }}
                title="开启后先尝试作答，再看推导"
              >
                <MessageCircleQuestion size={14} />
                <span>先试一题</span>
              </button>

              <VaultComposerToggle vault={vault} disabled={busy} />
            </div>

            <div className="learn-bar-right">
              <ComposerModelMenu />
              <motion.button
                type="submit"
                className="learn-go-btn"
                disabled={busy || tooLong || (topicLength < 2 && !pastedImg && !attachedVaultRef)}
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
            <div className="flex items-center justify-between gap-3 text-[13px] muted">
              <span className="orrery-section-num">拆卷结果 · 共 {ocrQuestions.length} 题</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  className="bg-transparent border-0 text-[13px] text-[var(--indigo)] font-medium cursor-pointer hover:underline"
                  disabled={openingRow !== null}
                  onClick={() => setOcrCollapsed((v) => !v)}
                >
                  {ocrCollapsed ? '展开' : '收起'}
                </button>
                <button
                  type="button"
                  className="bg-transparent border-0 text-[13px] muted cursor-pointer hover:text-[var(--crimson)]"
                  disabled={openingRow !== null}
                  onClick={() => {
                    setOcrQuestions([])
                    setOcrCollapsed(false)
                  }}
                >
                  清空
                </button>
              </div>
            </div>
            {!ocrCollapsed && (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {ocrQuestions.map((q) => (
                  q.editing ? (
                    <OcrCorrection key={q.index} row={q} busy={busy || ocrBusy}
                      onChange={question_md => updateRow(q, { question_md })}
                      onOpen={() => void launch(q)} />
                  ) : <div key={q.index}>
                    <button
                      type="button"
                      disabled={busy || ocrBusy}
                      onClick={() => void launch(q)}
                      className="learn-ocr-item"
                    >
                      <div className="text-[13.5px] font-medium text-[var(--indigo)]">
                        第 {q.index} 题 · {subCn[q.subject]} · <MathText text={q.title} />
                      </div>
                      <div className="text-[14.5px] leading-relaxed text-[var(--ink-2)] mt-1 line-clamp-3">
                        <MathText text={q.question_md} />
                      </div>
                    </button>
                    {openingRow === q.index ? (
                      <div className="learn-row-status">
                        <span role="status">正在打开这道题…</span>
                        <button type="button" onClick={() => {
                          launchRequest.current?.abort()
                          setBusy(false)
                          setOpeningRow(null)
                        }}>取消</button>
                      </div>
                    ) : q.error && (
                      <div className="learn-row-status">
                        <span role="alert">打开失败 · {q.error}</span>
                        <button type="button" disabled={busy || ocrBusy} onClick={() => void launch(q)}>
                          重试这道题
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <nav className="learn-foot-links learn-study-links" aria-label="学习入口">
          <Link to="/me/review?kind=cards"><BookOpen size={16} />复习卡片</Link>
          <Link to="/exams"><ClipboardList size={16} />专题测验</Link>
          <Link to="/me/classes"><Users size={16} />我的班级</Link>
        </nav>
        </div>
        <SciencePlate subject={subject} busy={busy} onAsk={text=>{
          const draft = topic.trimEnd()
          const alreadyAdded = draft === text || draft.endsWith('\n' + text)
          const next = alreadyAdded ? draft : draft ? draft + '\n' + text : text
          if(Array.from(next).length > TOPIC_LIMIT) {
            notify('加入读数后超过 2000 字，请先精简原问题。','error')
            return
          }
          setTopic(next)
          requestAnimationFrame(()=>{
            const field=promptRef.current
            field?.focus({preventScroll:true})
            field?.setSelectionRange(next.length,next.length)
            field?.scrollIntoView({block:'center'})
          })
        }}/>
        </section>
        <TodayPrescriptionStrip />

        <LearningAtlas
          busy={busy}
          topic={topic}
          subject={subject}
          recent={history?.sessions[0]}
          onUse={(question, nextSubject) => {
            setTopic(question)
            setSubject(nextSubject)
            requestAnimationFrame(() => {
              promptRef.current?.focus({ preventScroll: true })
              promptRef.current?.scrollIntoView({ block: 'center' })
              promptRef.current?.setSelectionRange(question.length, question.length)
            })
          }}
        />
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

function OcrCorrection({ row, busy, onChange, onOpen }: {
  row: OcrRow; busy: boolean; onChange: (text: string) => void; onOpen: () => void
}) {
  const length = Array.from(row.question_md.trim()).length
  const invalid = length < 2 || length > TOPIC_LIMIT
  return (
    <div>
      <label className="text-[13px]">
        第 {row.index} 题 · {subCn[row.subject]} · 请在这里修改，不会替换原问题
        <textarea className="field w-full" rows={5} value={row.question_md} disabled={busy}
          onChange={e => onChange(e.target.value)} />
      </label>
      <div className="learn-row-status">
        <span role={invalid ? 'alert' : 'status'}>当前 {length} 字，开课需要 2 至 {TOPIC_LIMIT} 字</span>
        <button type="button" disabled={busy || invalid} onClick={onOpen}>打开这道题</button>
      </div>
    </div>
  )
}

/** Layer 2 -> 3: Open-Folio Study Session with Resizable Book-Spine Split & Non-Hijacking Scroll */
function ActiveClassroom({ sessionId, commandsRef }: { sessionId: number } & LessonCommands) {
  const navigate = useNavigate()
  const location = useLocation()
  const navState = (location.state as ClassroomNavState | null) ?? null
  const activePlanItemId =
    new URLSearchParams(location.search).get('plan_item')?.trim() ||
    navState?.planItemId ||
    ''
  const { notify, settings, history } = useWorkspace()
  const feedback = useTactileFeedback()
  const isDesktop = useMinWidth(900)
  const placeholder = useComposerPlaceholder()
  const vault = usePersonalVaultControl(Boolean(navState?.vaultPaused))
  const effectiveVaultActive = vault.loaded
    ? vault.vaultActive
    : Boolean(navState?.initialVaultActive)

  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<SessionDetail>('/api/harness/sessions/' + sessionId)).data,
    [sessionId],
  )

  const [session, setSession] = useState<SessionDetail | null>(null)
  const opening = session && openingState(session)
  const [planOpen, setPlanOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [sharePopoverOpen, setSharePopoverOpen] = useState(false)
  const draft = useComposerDraft(sessionId)
  const { text: input, image: chatImg, setImage: setChatImg } = draft
  const [chatSketchOpen, setChatSketchOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [liveLog, setLiveLog] = useState<ThinkingLog | null>(null)
  const [streamDelta, setStreamDelta] = useState('')
  const [streamCitations, setStreamCitations] = useState<TurnCitationOut[]>([])
  const streamCitationsRef = useRef<TurnCitationOut[]>([])
  const [sessionCandidates, setSessionCandidates] = useState<PersonalMemoryOut[]>([])
  const [memoryRefreshKey, setMemoryRefreshKey] = useState(0)
  const [activeArtifact, setActiveArtifact] = useState<ActiveArtifactState | null>(null)
  const [stageCollapsed, setStageCollapsed] = useState(false)
  const [mobilePane, setMobilePane] = useState<'prose' | 'stage'>('prose')
  const [showJumpPill, setShowJumpPill] = useState(false)
  const [lastShare, setLastShare] = useState<{
    turnId: number
    url: string
    isPublic: boolean
    version: number
  } | null>(null)
  const [liveStage, setLiveStage] = useState<{ turnId: number; state: LiveScene } | null>(null)
  const liveSnapshotRef = useRef<{ turnId: number; state: LiveScene; inputs: string } | null>(null)
  const requestId = useRef(0)
  const stageBodyRef = useRef<HTMLElement>(null)
  const questionRef = useRef<HTMLInputElement>(null)
  const feedRef = useRef<HTMLDivElement>(null)
  const chatFileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const autoStartedRef = useRef(false)
  const lastOpenedTurnRef = useRef<number>(0)
  const isNearBottomRef = useRef<boolean>(true)
  const [draggingSplit, setDraggingSplit] = useState(false)
  const stagePanelRef = useRef<ImperativePanelHandle | null>(null)

  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current
    if (!el) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    const near = dist < 12
    isNearBottomRef.current = near
    setShowJumpPill(dist > 96)
  }, [])

  // An existing long manuscript opens at its title, away from the live edge.
  useLayoutEffect(handleFeedScroll, [handleFeedScroll, session?.id])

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
    if (!file || busy) return
    try {
      await draft.attach(file)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  useEffect(() => {
    if (!data) return
    setSession(data)
    if (Array.isArray(data.memory_candidates) && data.memory_candidates.length > 0) {
      setSessionCandidates((prev) => {
        const map = new Map(prev.map((m) => [m.id, m]))
        for (const cand of data.memory_candidates ?? []) {
          if (cand.status === 'candidate') map.set(cand.id, cand)
        }
        return Array.from(map.values())
      })
    }
  }, [data])


  // Wait for a drag to finish. A viewport change must never select a new turn.
  useLayoutEffect(() => {
    if (!session?.turns || draggingSplit) return
    for (let i = session.turns.length - 1; i >= 0; i--) {
      const artifact = turnArtifact(session.turns[i], session.title)
      if (!artifact) continue
      if (artifact.turnId === lastOpenedTurnRef.current) return
      lastOpenedTurnRef.current = artifact.turnId
      setActiveArtifact(artifact)
      stagePanelRef.current?.expand()
      return
    }
  }, [session, draggingSplit])

  useLayoutEffect(() => {
    const stage = stageBodyRef.current
    if (stage) stage.scrollTop = 0
    return () => { requestId.current++ }
  }, [activeArtifact?.turnId])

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
      abortRef.current = null
    }
  }, [])

  // Auto-trigger initial run after defer_run navigation
  useEffect(() => {
    if (opening !== 'deferred' || autoStartedRef.current || busy) return
    if (!vault.loaded && navState?.initialVaultActive === undefined) return
    void respond({ initial_run: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening, vault.loaded])

  // Only follow a stream that the reader has left at the bottom.
  useEffect(() => {
    const el = feedRef.current
    if (!el) return
    if (isNearBottomRef.current && (busy || liveLog)) {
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
    streamCitations.length,
  ])

  function stopStreaming() {
    abortRef.current?.abort()
    abortRef.current = null
    setStreamDelta('')
    setStreamCitations([])
    streamCitationsRef.current = []
    setBusy(false)
    setLiveLog((prev) => (prev && !opening ? { ...prev, running: false } : null))
    notify('已停止当前推演')
  }

  async function respond(payload: {
    message?: string
    answer?: { turn_id: number; choice_id?: string; text?: string; thinking?: string }
    observation_summary?: string
    request_demo?: boolean
    allow_offline_fallback?: boolean
    request_native_lab?: boolean
    request_video?: boolean
    initial_run?: boolean
    image_data_url?: string
  }, fromComposer = false) {
    // The controller locks the request immediately, before React renders disabled buttons.
    if (busy || abortRef.current) return
    if (payload.initial_run) autoStartedRef.current = true
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setStreamDelta('')
    setStreamCitations([])
    streamCitationsRef.current = []
    setLiveLog({
      steps: [],
      thoughtText: '',
      elapsedSec: 0,
      running: true,
    })

    const wasPausedForTurn = vault.pausedForTurn
    const useVaultForTurn = payload.initial_run
      ? openingVaultChoice(wasPausedForTurn, navState?.initialVaultActive)
      : effectiveVaultActive

    const requestBody: Record<string, unknown> = {
      ...payload,
      use_personal_vault: useVaultForTurn,
      ...(activePlanItemId ? { plan_item_id: activePlanItemId } : {}),
    }

    let receivedSession = false
    let pendingOpening = Boolean(payload.initial_run)
    let streamError = ''
    function acceptSession(next: SessionDetail) {
      receivedSession = true
      pendingOpening = Boolean(opening && openingState(next))
      setSession(next)
      if (wasPausedForTurn && !pendingOpening) vault.resetPauseForTurn()
    }

    try {
      await postSSE(
        `/api/harness/sessions/${sessionId}/stream`,
        requestBody,
        {
          signal: ctrl.signal,
          onEvent: (ev, evData) => {
            if (ctrl.signal.aborted || abortRef.current !== ctrl) return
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
            } else if (ev === 'citations') {
              const parsed = extractCitationsPayload(evData)
              if (parsed.length > 0) {
                streamCitationsRef.current = parsed
                setStreamCitations(parsed)
              }
            } else if (ev === 'memory_candidate' || ev === 'memory_candidates') {
              const incoming = extractMemoryCandidatesPayload(evData)
              if (incoming.length > 0) {
                setSessionCandidates((prev) => {
                  const map = new Map(prev.map((m) => [m.id, m]))
                  for (const item of incoming) map.set(item.id, item)
                  return Array.from(map.values())
                })
              }
            } else if (ev === 'delta') {
              const delta = String(evData.delta || '')
              if (delta) setStreamDelta((prev) => prev + delta)
            } else if (ev === 'session') {
              if (evData.id !== sessionId || !Array.isArray(evData.turns)) return
              if (fromComposer) draft.discard()
              const nextSession = evData as unknown as SessionDetail
              if (
                streamCitationsRef.current.length > 0 &&
                Array.isArray(nextSession.turns) &&
                nextSession.turns.length > 0
              ) {
                const turnsCopy = [...nextSession.turns]
                for (let i = turnsCopy.length - 1; i >= 0; i--) {
                  if (turnsCopy[i].role === 'assistant') {
                    if (!turnsCopy[i].citations || turnsCopy[i].citations?.length === 0) {
                      turnsCopy[i] = { ...turnsCopy[i], citations: streamCitationsRef.current }
                    }
                    break
                  }
                }
                nextSession.turns = turnsCopy
              }
              if (
                Array.isArray(nextSession.memory_candidates) &&
                nextSession.memory_candidates.length > 0
              ) {
                setSessionCandidates((prev) => {
                  const map = new Map(prev.map((m) => [m.id, m]))
                  for (const item of nextSession.memory_candidates ?? []) {
                    if (item.status === 'candidate') map.set(item.id, item)
                  }
                  return Array.from(map.values())
                })
              }
              acceptSession(nextSession)
              setStreamDelta('')
              setStreamCitations([])
              streamCitationsRef.current = []
            } else if (ev === 'error') {
              streamError = String(evData.message || '推演失败')
            }
          },
        },
      )
    } catch (e) {
      if (!ctrl.signal.aborted && (e as { name?: string })?.name !== 'AbortError') {
        streamError = errorMessage(e)
      }
    } finally {
      // The server may have committed just before a broken stream. Read once
      // under the same lock, without resending the question or replacing a delivered reply.
      if (opening && !receivedSession && !ctrl.signal.aborted) {
        try {
          const { data: latest } = await api.get<SessionDetail>(`/api/harness/sessions/${sessionId}`, {
            signal: ctrl.signal, timeout: 6000,
          })
          if (abortRef.current !== ctrl) return
          if (latest.id === sessionId && Array.isArray(latest.turns)) acceptSession(latest)
        } catch {
          // Keep the last confirmed question and notice available for a manual retry.
        }
        streamError ||= '讲解连接中断，请查看课堂中已保存的内容。'
      }
      if (abortRef.current !== ctrl) return
      if (streamError) notify(streamError, 'error')
      abortRef.current = null
      setBusy(false)
      setStreamDelta('')
      setStreamCitations([])
      streamCitationsRef.current = []
      setMemoryRefreshKey((k) => k + 1)
      setLiveLog((prev) => {
        if (!prev || pendingOpening) return null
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
    if (!session || !activeArtifact || sharing) return
    setSharing(true)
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
      setLastShare({ turnId: activeArtifact.turnId, url: data.share_url, isPublic, version: data.version })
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
    } finally {
      setSharing(false)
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
    try {
      await api.delete(`/api/harness/sessions/${sessionId}`)
      draft.discard()
      navigate('/learn')
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const stageOpen = !!activeArtifact && (isDesktop ? !stageCollapsed : mobilePane === 'stage')

  function openArtifact(next: ActiveArtifactState) {
    feedback.click()
    if (activeArtifact?.turnId !== next.turnId) setActiveArtifact(next)
    if (isDesktop) stagePanelRef.current?.expand()
    else setMobilePane('stage')
    window.requestAnimationFrame(() => stageBodyRef.current?.focus({ preventScroll: true }))
  }

  function requestDemo() {
    void respond({ request_demo: true, message: '请为当前这一步生成动态交互过程演示' })
  }

  function toggleDemo() {
    if (!activeArtifact) return requestDemo()
    if (!stageOpen) return openArtifact(activeArtifact)
    feedback.click()
    if (isDesktop) stagePanelRef.current?.collapse()
    else setMobilePane('prose')
  }

  function captureScene(state: LiveScene) {
    if (!activeArtifact) return
    const { scene } = state
    const inputs = JSON.stringify([
      scene.params,
      'functions' in scene && scene.functions,
      'molecule' in scene && scene.molecule?.id,
    ])
    const previous = liveSnapshotRef.current
    const snapshot = { turnId: activeArtifact.turnId, state, inputs }
    liveSnapshotRef.current = snapshot
    // Playback can change live readings every frame without changing the inputs
    // being verified. Only an edit should supersede that request.
    if (state.dirty) {
      if (previous?.turnId === snapshot.turnId && previous.state.dirty && previous.inputs === inputs) return
      requestId.current++
    }
    setLiveStage(snapshot)
  }

  async function verifyScene<T>(path: string, body: unknown): Promise<T> {
    const id = ++requestId.current
    const { data: result } = await api.post<T>(path, body)
    if (id !== requestId.current) throw new DOMException('实验条件已改变', 'AbortError')
    return result
  }

  function triggerStageShare(isPublicGallery = false) {
    if (!activeArtifact) return
    if (activeArtifact.kind === 'sandbox') {
      const { artifact } = activeArtifact
      return shareArtifact('sandbox_demo', artifact.title, artifact, {
        verified: !!artifact.verified,
        label: artifact.verified ? '模型结构校验通过' : '自定义动态仿真',
      }, { isPublicGallery })
    }
    const snapshot = liveSnapshotRef.current
    const live = snapshot?.turnId === activeArtifact.turnId ? snapshot.state : null
    const scene = live?.scene ?? activeArtifact.scene
    const badge = live?.verification ?? scene.verification
    const verification = live?.dirty
      ? { ...badge, verified: false, label: '参数已调整，待重新核验', checks: [] }
      : badge
    return shareArtifact(activeArtifact.kind, scene.title, { ...scene, verification }, verification, { isPublicGallery })
  }

  useImperativeHandle(commandsRef, () => {
    if (!session) return []
    const items: CommandPaletteItem[] = [
      {
        id: 'lesson-demo', group: '当前讲堂', icon: <FlaskConical size={15} />,
        label: !activeArtifact ? '生成动态演示' : stageOpen ? '收起动态演示' : '展开动态演示',
        disabled: !activeArtifact && busy, onSelect: toggleDemo,
      },
      {
        id: 'lesson-ask', group: '当前讲堂', icon: <MessageCircleQuestion size={15} />,
        label: '继续追问', disabled: busy,
        onSelect: () => {
          setMobilePane('prose')
          window.requestAnimationFrame(() => questionRef.current?.focus())
        },
      },
      {
        id: 'lesson-graph', group: '当前讲解', icon: <Orbit size={15} />,
        label: '将本节收入知识图谱', disabled: extracting || busy, onSelect: () => void extractToGraph(),
      },
    ]
    if (activeArtifact) {
      items.push({
        id: 'lesson-private-link', group: '当前讲堂', icon: <Lock size={15} />,
        label: '复制当前实验的私密链接', disabled: sharing,
        onSelect: () => void triggerStageShare(false),
      })
    }
    return items
  })

  if (loading && !session) return <Loading />
  if (error && !session) {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-6">
        <ErrorNotice error={error} retry={reload} />
        <button type="button" className="btn ghost" onClick={() => navigate('/learn', { replace: true })}>
          返回学习首页
        </button>
      </div>
    )
  }
  if (!session) return null

  const nodes = session.plan?.nodes ?? []
  const curIdx = Math.max(0, nodes.findIndex((n) => n.id === session.current_node_id))
  const curNode = nodes[curIdx]
  const masteredCount = nodes.filter((n) => n.status === 'mastered').length
  const turns = session.turns ?? []
  const fork = forkIntroduction(turns)
  const source = session.plan?.share_source ?? fork
  const lessonTitle = source ? session.title.replace(/^复刻\s*·\s*/, '') : session.title
  const stageLabel = session.phase === 'completed' ? '已完成'
    : session.phase === 'probing' ? '预判'
    : session.phase === 'planning' ? '准备中'
    : curNode?.id.endsWith('-observe') ? '观察'
    : curNode?.id.endsWith('-explain') ? '解释'
    : curNode?.id.endsWith('-transfer') ? '迁移'
    : '探究'
  const live = liveStage?.turnId === activeArtifact?.turnId ? liveStage?.state : null
  const activeVerification = live
    ? {
        verified: !live.dirty && live.verification.verified,
        label: live.dirty ? '参数已调整，待重新核验' : live.verification.label,
        scopeNotice: live.verification.scope_notice,
        checks: live.dirty ? [] : live.verification.checks ?? [],
      }
    : extractVerificationNotes(activeArtifact)

  const readingColumn = (
    <div className="learn-chat-pane">
      <div className="learn-feed" ref={feedRef} onScroll={handleFeedScroll}>
        <div className="learn-feed-inner">
          <header className="learn-lesson-title">
            <h1><MathText text={lessonTitle} /></h1>
            <div className="learn-lesson-meta">
              <span>{subCn[session.subject]}</span>
              {source && <span>来自 {source.author_name.split(/[（(]/)[0].trim()} 的实验手稿 · 第 {source.version} 版</span>}
              {activeVerification && (
                <ScholarCitation
                  marker={activeVerification.verified ? '核验记录' : '待核验'}
                  variant={activeVerification.verified ? 'emerald' : 'brass'}
                  title={activeVerification.label}
                  quote={activeVerification.scopeNotice || '调整参数后，需要重新核验当前读数。'}
                  note={activeVerification.checks.slice(0, 3).map((c) => `${c.passed ? '✓' : '·'} ${c.name}`).join(' · ')}
                />
              )}
            </div>
          </header>

          {turns.map((turn, idx) => {
            const artifact = turnArtifact(turn, lessonTitle)
            const selected = artifact && activeArtifact?.turnId === turn.id
            const retryOpening = idx === 1 && (opening === 'unconfigured' || opening === 'llm_error')
            const modelError = retryOpening && opening === 'llm_error'
            const noticeTitle = modelError ? '讲解生成失败' : retryOpening ? '开课时尚未连接大模型' : '尚未连接大模型'
            const duplicateQuestion = idx === 0 && turn.role === 'user' && turn.content_md.trim() === lessonTitle.trim()
            if (duplicateQuestion && !turn.widget) return null
            const prevPhase = idx > 0 ? turns[idx - 1].phase : null
            const showDivider = prevPhase && prevPhase !== turn.phase
            return (
              <div key={turn.id} className="learn-turn-wrap">
                {showDivider && (
                  <div className="learn-phase-divider">
                    <span>
                      {turn.phase === 'teaching'
                        ? '已作答，接下来看推导'
                        : turn.phase === 'completed'
                          ? '本节讲解已完成 · 可随时收入知识图谱'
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
                      {!duplicateQuestion && <MathText text={turn.content_md} />}
                    </div>
                  </div>
                ) : artifact ? (
                  <button
                    type="button"
                    className="learn-artifact-link"
                    onClick={() => openArtifact(artifact)}
                    aria-controls="lesson-instrument"
                  >
                    {selected && stageOpen ? (
                      <><ArrowUpRight size={15} />右侧已展开</>
                    ) : (
                      <>
                        <FlaskConical size={15} />
                        {selected || artifact.title === lessonTitle ? '打开动态演示' : <MathText text={artifact.title} />}
                      </>
                    )}
                  </button>
                ) : turn.role === 'demo_artifact' && turn.widget?.kind === 'demo' ? (
                  <div className="learn-demo-inline">
                    <EmbeddedDemo visual={turn.widget.visual} />
                  </div>
                ) : retryOpening || turn.mode === 'unconfigured' || isUnconfiguredModelTurn(turn.content_md) ? (
                  <article className="learn-model-callout" role="status" aria-label={noticeTitle}>
                    <div className="learn-model-callout__head">
                      <Settings2 size={16} className="shrink-0 text-[var(--brass-text)]" />
                      <strong>{noticeTitle}</strong>
                    </div>
                    <p className="learn-model-callout__body">
                      {retryOpening ? (
                        <>
                          原题{turns[0].widget?.kind === 'user_image' && '和图片'}已保留。
                          {modelError ? '可以直接重试，也可以换个模型再试。' : '请先配置模型，再回到这里点击「重试原题」。'}
                        </>
                      ) : '当前尚未配置可用的大模型接口，暂无法生成 AI 分步讲解。请先接入 ChatGPT 订阅或 DeepSeek / OpenAI / Gemini API 后继续提问；离线交互实验仍可通过「动态演示」直接体验。'}
                    </p>
                    {modelError && turn.content_md && (
                      <details className="learn-model-callout__details">
                        <summary>查看失败原因</summary>
                        <MarkdownMath markdown={turn.content_md} />
                      </details>
                    )}
                    <div className="learn-model-callout__actions">
                      {retryOpening && (
                        <TactileButton
                          variant={modelError ? 'primary' : 'outline'}
                          size="sm"
                          iconLeft={<RotateCcw size={14} />}
                          disabled={busy || extracting || loading || vault.saving}
                          onClick={() => void respond({ initial_run: true })}
                        >
                          重试原题
                        </TactileButton>
                      )}
                      <TactileButton
                        variant={modelError ? 'outline' : 'primary'}
                        size="sm"
                        disabled={busy}
                        iconLeft={<Settings2 size={14} />}
                        onClick={() => settings('model')}
                      >
                        配置模型与接口
                      </TactileButton>
                      {!modelError && !activeArtifact && (
                        <TactileButton
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          iconLeft={<FlaskConical size={14} />}
                          onClick={() => void respond({
                            request_demo: true,
                            allow_offline_fallback: true,
                            message: '请为当前这一步生成离线动态演示',
                          })}
                        >
                          先体验离线动态演示
                        </TactileButton>
                      )}
                    </div>
                  </article>
                ) : (
                  <article className="learn-ai-turn">
                    <MarkdownMath markdown={turn.id === fork?.id ? fork.text : turn.content_md} />

                    {turn.citations && turn.citations.length > 0 && (
                      <TurnCitationsRow citations={turn.citations} />
                    )}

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
              {(streamDelta || streamCitations.length > 0) && (
                <article className="learn-ai-turn">
                  {streamDelta && (
                    <>
                      <MarkdownMath markdown={streamDelta} streaming />
                      <span aria-hidden="true" className="learn-stream-cursor" />
                    </>
                  )}
                  {streamCitations.length > 0 && (
                    <TurnCitationsRow citations={streamCitations} />
                  )}
                </article>
              )}
            </div>
          )}

          <MemoryCandidateBanner
            sessionId={session.id}
            subject={session.subject}
            externalCandidates={sessionCandidates}
            refreshKey={memoryRefreshKey}
            onMemoryConfirmed={() => void vault.refreshStats()}
          />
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
        <DraftNotice draft={draft} busy={busy} followUp onDiscard={() => {
          draft.discard()
          questionRef.current?.focus()
        }} />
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
                disabled={busy}
                aria-label="移除图片"
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--ink)] text-[var(--surface)] grid place-items-center"
              >
                <X size={11} />
              </button>
            </div>
            <span className="muted text-[13px]">已附上图片，回车或点击发送即可继续讲解</span>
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
              }, true)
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
            ref={questionRef}
            aria-label="继续追问"
            maxLength={3000}
            value={input}
            disabled={busy}
            onChange={(e) => draft.change({ text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                e.preventDefault()
              }
            }}
            onPaste={(e) => {
              const f = getPastedImageFile(e)
              if (f) {
                e.preventDefault()
                void attachChatFile(f)
              }
            }}
            placeholder={placeholder}
          />
          <VaultComposerToggle vault={vault} compact disabled={busy} />
          <ComposerModelMenu />
          {busy ? (
            <button
              type="button"
              onClick={(event) => {
                // This control becomes the submit button once the stream stops.
                event.preventDefault()
                stopStreaming()
              }}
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

  const instrumentStage = activeArtifact && (
    <aside
      id="lesson-instrument"
      ref={stageBodyRef}
      tabIndex={-1}
      aria-label="动态演示"
      className="learn-stage-body"
      data-scroll-area
    >
      {activeArtifact.kind === 'stem_scene' ? (
        <StemScene
          embedded
          key={activeArtifact.turnId}
          scene={activeArtifact.scene}
          onObserved={(summary) => void respond({ observation_summary: summary })}
          onStateChange={captureScene}
          onVerifyMath={(expr, params) =>
            verifyScene<StemVerificationBadge>('/api/harness/verify-math', {
              expr, params, domain: activeArtifact.scene.domain,
            })
          }
        />
      ) : activeArtifact.kind === 'physics_scene' ? (
        <PhysicsScene
          embedded
          key={activeArtifact.turnId}
          scene={activeArtifact.scene}
          onObserved={(summary) => void respond({ observation_summary: summary })}
          onStateChange={captureScene}
          onVerifyPhysics={(modelKind, params) =>
            verifyScene<PhysicsVerificationBadge>('/api/harness/verify-physics', {
              model_kind: modelKind, params,
            })
          }
        />
      ) : activeArtifact.kind === 'chemistry_scene' ? (
        <ChemistryScene
          embedded
          key={activeArtifact.turnId}
          scene={activeArtifact.scene}
          onObserved={(summary) => void respond({ observation_summary: summary })}
          onStateChange={captureScene}
          onVerifyChemistry={(modelKind, payload) =>
            verifyScene<ChemistryVerificationBadge>('/api/harness/verify-chemistry', {
              model_kind: modelKind, params: payload.params, molecule_id: payload.molecule_id,
            })
          }
        />
      ) : (
        <SandboxArtifactFrame
          embedded
          key={activeArtifact.turnId}
          artifact={activeArtifact.artifact}
          problemText={activeArtifact.problemText}
          allowRefine={activeArtifact.allowRefine}
          onArtifactChange={(nextArtifact) => {
            const turnId = activeArtifact.turnId
            setActiveArtifact((prev) =>
              prev && prev.kind === 'sandbox' && prev.turnId === turnId
                ? { ...prev, title: nextArtifact.title || prev.title, artifact: nextArtifact }
                : prev,
            )
            setSession((prev) => {
              if (!prev?.turns) return prev
              return {
                ...prev,
                turns: prev.turns.map((t) =>
                  t.id === turnId &&
                  t.widget &&
                  (t.widget.kind === 'sandbox_demo' || t.widget.kind === 'sandbox_video')
                    ? {
                        ...t,
                        widget: {
                          ...t.widget,
                          title: nextArtifact.title || t.widget.title,
                          artifact: nextArtifact,
                        },
                      }
                    : t,
                ),
              }
            })
          }}
        />
      )}
    </aside>
  )

  return (
    <div className="learn-room">
      <header className="learn-topbar">
        <div className="learn-topbar__left">
          <button
            type="button"
            className="learn-top-btn"
            onClick={() => navigate('/learn')}
            aria-label="返回提问首页"
            title="返回提问首页"
          >
            <ArrowLeft size={15} />
            <span className="hidden sm:inline">返回</span>
          </button>

          <button
            type="button"
            className="learn-top-btn"
            onClick={() => {
              feedback.thunk()
              history?.open()
            }}
            aria-label="打开最近学习记录"
            title="打开最近学习记录"
          >
            <History size={15} />
            <span className="hidden sm:inline">历史</span>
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
              <span>{stageLabel}{nodes.length > 0 && ` ${curIdx + 1}/${nodes.length}`}</span>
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
                  <BookMarked size={15} className="text-[var(--vermilion)] shrink-0 mt-0.5" />
                ) : (
                  <Circle size={14} className="text-[var(--muted)] opacity-50 shrink-0 mt-0.5" />
                )}
                <span>
                  {i + 1}. <MathText text={fork && i === 0 ? '观察初始条件与变化' : n.title} />
                </span>
              </li>
            ))}
          </ol>
          {session.evidence && (
            <div className="learn-evidence-strip" aria-label="本课学习记录">
              {([['predict', '预判'], ['observe', '观察'], ['explain', '解释'], ['transfer', '迁移']] as const)
                .map(([key, label]) => {
                  const done = session.evidence?.stages_done?.[key]
                  const passed = key === 'transfer' && session.evidence?.transfer_passed
                  return (
                    <span key={key} className={'learn-evidence-step' + (passed ? ' is-verified' : done ? ' is-done' : '')}>
                      {passed ? '✓' : done ? '·' : ''}{label}
                    </span>
                  )
                })}
            </div>
          )}
        </OriginPopover>

        <div className="learn-topbar__right">
          {activeArtifact && (
            <OriginPopover
              open={sharePopoverOpen}
              onOpenChange={setSharePopoverOpen}
              side="bottom"
              align="end"
              sideOffset={8}
              contentClassName="learn-share-pop"
              ariaLabel="选择分享范围"
              trigger={
                <button type="button" className="learn-top-btn" aria-label="分享" title="分享当前实验">
                  <Share2 size={15} />
                  <span className="hidden sm:inline">分享</span>
                </button>
              }
            >
              <button type="button" className="learn-share-option" disabled={sharing}
                onClick={() => void triggerStageShare(false)}>
                <Lock size={15} className="text-[var(--indigo)] shrink-0 mt-0.5" />
                <span>
                  <strong>复制私密链接</strong>
                  仅持有链接的人可打开当前实验。
                </span>
              </button>
              <button type="button" className="learn-share-option" disabled={sharing}
                onClick={() => void triggerStageShare(true)}>
                <Globe size={15} className="text-[var(--vermilion)] shrink-0 mt-0.5" />
                <span>
                  <strong>公开发布至科学展馆</strong>
                  所有人都可以浏览和复刻本次实验。
                </span>
              </button>
              {lastShare?.turnId === activeArtifact.turnId && (
                <Link className="learn-last-share" to={lastShare.url} target="_blank" rel="noreferrer">
                  打开上次{lastShare.isPublic ? '公开' : '私密'}分享 · 第 {lastShare.version} 版
                  <ExternalLink size={13} />
                </Link>
              )}
            </OriginPopover>
          )}

          <button
            type="button"
            className="learn-top-btn"
            disabled={!activeArtifact && busy}
            aria-expanded={activeArtifact ? stageOpen : undefined}
            aria-controls={activeArtifact ? 'lesson-instrument' : undefined}
            onClick={toggleDemo}
            aria-label={!activeArtifact ? '生成动态演示' : stageOpen ? '收起动态演示' : '展开动态演示'}
            title={!activeArtifact ? '为当前步骤生成动态演示' : stageOpen ? '收起演示，保留参数' : '展开动态演示'}
          >
            {!activeArtifact ? <Film size={15} /> : stageOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
            <span>{!isDesktop && stageOpen ? '讲解' : '动态演示'}</span>
          </button>

          <OriginPopover
            open={moreOpen}
            onOpenChange={setMoreOpen}
            side="bottom"
            align="end"
            sideOffset={8}
            contentClassName="learn-menu-pop"
            ariaLabel="更多工具"
            trigger={
              <button type="button" className="icon-btn" aria-label="更多工具">
                <MoreHorizontal size={17} />
              </button>
            }
          >
            {activeArtifact && (
              <button type="button" disabled={busy} onClick={() => {
                setMoreOpen(false)
                requestDemo()
              }}>
                <FlaskConical size={14} />
                <span>为当前步骤生成新演示</span>
              </button>
            )}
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
              <span>{extracting ? '正在收入图谱…' : '收入知识图谱'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false)
                navigate('/learn')
              }}
            >
              <Plus size={14} />
              <span>新建提问</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false)
                navigate('/me')
              }}
            >
              <Orbit size={14} />
              <span>前往知识图谱</span>
            </button>
            <div className="h-px my-1 mx-2 bg-[var(--line)]" />
            <button type="button" className="is-danger" onClick={() => {
              setMoreOpen(false)
              setDeleteOpen(true)
            }}>
              <Trash2 size={14} />
              <span>删除这条记录</span>
            </button>
          </OriginPopover>
        </div>
      </header>

      {/* Keep both panels mounted, including while the first demo is being generated. */}
      <div className="learn-workspace">
        <PanelGroup
          direction="horizontal"
          autoSaveId="orrery-study-split-v6"
          className={isDesktop && activeArtifact ? 'learn-split-group' : 'learn-split-group is-stacked'}
        >
          <Panel
            id="folio-reading"
            order={1}
            defaultSize={42}
            minSize={30}
            className={`learn-panel-col${!isDesktop && stageOpen ? ' is-inactive' : ''}`}
          >
            {readingColumn}
          </Panel>
          <PanelResizeHandle
            disabled={!isDesktop || !activeArtifact || stageCollapsed}
            aria-label="调整书稿与实验台宽度"
            className={'learn-spine-handle' + (stageCollapsed ? ' is-collapsed' : '')}
            hitAreaMargins={{ coarse: 16, fine: 6 }}
            onDragging={setDraggingSplit}
          >
            <div className="learn-spine-handle__dot" aria-hidden="true">
              <span /><span /><span />
            </div>
          </PanelResizeHandle>
          <Panel
            ref={stagePanelRef}
            id="folio-stage"
            order={2}
            defaultSize={58}
            minSize={30}
            maxSize={70}
            collapsible
            collapsedSize={0}
            onCollapse={() => setStageCollapsed(true)}
            onExpand={() => setStageCollapsed(false)}
            className={`learn-panel-col${stageOpen ? '' : ' is-inactive'}`}
          >
            {instrumentStage}
          </Panel>
        </PanelGroup>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="删除这条学习记录？"
        description="本次对话、演示和记录会一并删除，无法恢复。"
        confirmLabel="删除"
        tone="danger"
        onConfirm={removeSession}
      />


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
      ? '先试一题'
      : widget.role === 'predict'
        ? '先做预判'
        : widget.role === 'transfer'
          ? '迁移检验'
          : '即时检验'

  return (
    <div className={'learn-card' + (answered ? ' is-done' : '')}>
      <div className="learn-card-head">
        <span className="orrery-section-num">{roleLabel}</span>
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
              className="field flex-1 text-[13px]"
              value={thinking}
              onChange={(e) => setThinking(e.target.value)}
              placeholder="可选：写一句你的判断依据，方便针对性讲解…"
            />
          ) : (
            <button
              type="button"
              className="link text-[13px]"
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
        <span className="orrery-section-num">口述复盘</span>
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
          <div className="rounded-md bg-[var(--surface-2)] border border-[var(--line)] p-3 text-[13.5px]">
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
        <button type="button" className="btn text-[13px]" onClick={() => setExpanded((v) => !v)}>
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
