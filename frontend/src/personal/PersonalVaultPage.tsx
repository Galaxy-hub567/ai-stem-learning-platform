import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import axios from 'axios'
import {
  AlertTriangle,
  ArchiveRestore,
  ArrowUpRight,
  Check,
  CheckCircle2,
  CloudOff,
  Database,
  Download,
  Eye,
  FileText,
  FileUp,
  Layers,
  Pause,
  PenLine,
  Play,
  Plus,
  RefreshCw,
  Search,
  BookMarked,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import { Engraving } from '../design/Engraving'
import {
  FolioTabs,
  OriginPopover,
  ScrollArea,
  SegmentedControl,
  SelectField,
  SpatialDrawer,
  SpatialModal,
  TactileButton,
  confirmAction,
  type FolioTabItem,
  type SegmentedControlOption,
  type SelectFieldOption,
} from '../design'
import { ErrorNotice, Loading, MathText, useWorkspace } from '../ui'
import { MarkdownMath } from '../MarkdownMath'
import { LiveResourceDiscoverySection } from '../components/LiveResourceDiscoverySection'
import {
  clearOfflineMirror,
  deriveVaultDeepLink,
  readOfflineVault,
  searchOfflineVault,
  syncOfflineMirror,
} from './offlineMirror'
import type {
  LearnerProfileOut,
  LearnerProfileUpdate,
  MemoryKind,
  MemoryStatus,
  PersonalMemoryListOut,
  PersonalMemoryOut,
  PersonalVaultItemDetailOut,
  PersonalVaultItemOut,
  TeachingStyle,
  VaultExportOut,
  VaultImportCommitOut,
  VaultImportPreviewOut,
  VaultItemKind,
  VaultSearchHitOut,
  VaultSearchResponseOut,
  VaultStatsOut,
} from './types'
import './vault.css'

type VaultFilterKind = 'all' | 'document' | 'note' | 'wrong' | 'card' | 'concept' | 'experiment'
type SubjectChoice = 'none' | 'math' | 'physics' | 'chemistry'
type AddModalTab = 'upload' | 'excerpt'
type BackupModalTab = 'export' | 'import'
type ExportFormat = 'db' | 'json'
type DailyBudgetOption = '15' | '30' | '45' | '60'

const FILTER_OPTIONS: ReadonlyArray<SegmentedControlOption<VaultFilterKind>> = [
  { value: 'all', label: '全部' },
  { value: 'document', label: '私有资料' },
  { value: 'note', label: '笔记' },
  { value: 'wrong', label: '错题' },
  { value: 'card', label: '卡片' },
  { value: 'concept', label: '图谱' },
  { value: 'experiment', label: '实验' },
]

const SUBJECT_SEGMENT_OPTIONS: ReadonlyArray<SegmentedControlOption<SubjectChoice>> = [
  { value: 'none', label: '不限学科' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

const SUBJECT_SELECT_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: 'none', label: '通用（不限学科）' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

const MEMORY_KIND_SELECT_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: 'misconception', label: '易错点', hint: '高频失误与概念混淆' },
  { value: 'preference', label: '偏好', hint: '讲解节奏与表达方式' },
  { value: 'strategy', label: '策略', hint: '解题思路与作图习惯' },
  { value: 'goal', label: '目标', hint: '阶段冲刺与复习重点' },
  { value: 'strength', label: '优势', hint: '已掌握的强项与直觉' },
]

const TEACHING_STYLE_OPTIONS: ReadonlyArray<SegmentedControlOption<TeachingStyle>> = [
  { value: 'balanced', label: '自然讲解' },
  { value: 'intuition_first', label: '直觉优先' },
  { value: 'proof_first', label: '严谨推导' },
  { value: 'exam_sprint', label: '真题冲刺' },
]

const DAILY_BUDGET_OPTIONS: ReadonlyArray<SegmentedControlOption<DailyBudgetOption>> = [
  { value: '15', label: '15 分钟' },
  { value: '30', label: '30 分钟' },
  { value: '45', label: '45 分钟' },
  { value: '60', label: '60 分钟' },
]

const ADD_MODAL_TABS: ReadonlyArray<FolioTabItem<AddModalTab>> = [
  { id: 'upload', label: '上传文件', icon: <Upload size={14} /> },
  { id: 'excerpt', label: '快捷摘录 / 公式', icon: <FileText size={14} /> },
]

const BACKUP_MODAL_TABS: ReadonlyArray<FolioTabItem<BackupModalTab>> = [
  { id: 'export', label: '导出个人库', icon: <Download size={14} /> },
  { id: 'import', label: '导入恢复', icon: <ArchiveRestore size={14} /> },
]

const EXPORT_FORMAT_OPTIONS: ReadonlyArray<SegmentedControlOption<ExportFormat>> = [
  { value: 'db', label: '.orrery.db (SQLite 单文件)' },
  { value: 'json', label: '.orrery.json (JSON 快照)' },
]

const KIND_LABELS: Record<VaultItemKind, string> = {
  document: '私有资料',
  textbook_excerpt: '教材摘录',
  note: '笔记',
  wrong: '错题',
  card: '卡片',
  concept: '图谱',
  experiment: '实验',
  lesson: '课堂手稿',
  memory: 'AI 记忆',
}

const KIND_TONES: Record<VaultItemKind, string> = {
  document: 'indigo',
  textbook_excerpt: 'indigo',
  note: 'brass',
  lesson: 'brass',
  wrong: 'crimson',
  card: 'vermilion',
  memory: 'vermilion',
  concept: 'emerald',
  experiment: 'emerald',
}

const MEMORY_KIND_META: Record<MemoryKind, { label: string; tone: string }> = {
  misconception: { label: '易错点', tone: 'crimson' },
  preference: { label: '偏好', tone: 'indigo' },
  strategy: { label: '策略', tone: 'brass' },
  goal: { label: '目标', tone: 'vermilion' },
  strength: { label: '优势', tone: 'emerald' },
}

const ORIGIN_LABELS: Record<PersonalMemoryOut['origin'], string> = {
  ai: 'AI 提炼',
  user: '手动添加',
  system: '系统同步',
}

const SUBJECT_LABELS: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
}

const SUMMARY_ENTITY_LABELS: Record<string, string> = {
  item: '知识库条目',
  items: '知识库条目',
  vault_item: '知识库条目',
  vault_items: '知识库条目',
  chunk: '检索片段',
  chunks: '检索片段',
  vault_chunk: '检索片段',
  vault_chunks: '检索片段',
  vault_originals: '原始附件',
  originals: '原始附件',
  memory: 'AI 记忆',
  memories: 'AI 记忆',
  personal_memory: 'AI 记忆',
  personal_memories: 'AI 记忆',
  note: '学习笔记',
  notes: '学习笔记',
  study_note: '学习笔记',
  study_notes: '学习笔记',
  wrong: '错题记录',
  wrongs: '错题记录',
  wrong_question: '错题记录',
  wrong_questions: '错题记录',
  flashcard: '复习闪卡',
  flashcards: '复习闪卡',
  card: '复习闪卡',
  cards: '复习闪卡',
  review_log: '复习日志',
  review_logs: '复习日志',
  flashcard_review_logs: '复习日志',
  concept_node: '知识图谱',
  concept_nodes: '知识图谱',
  concept_edge: '图谱连边',
  concept_edges: '图谱连边',
  profile: '学习画像',
  learner_profile: '学习画像',
}

const CONFLICT_RESOLUTION_LABELS: Record<string, string> = {
  skip_duplicate: '保留现有条目（跳过重复）',
  skip: '跳过重复',
  merge: '合并更新',
  overwrite: '覆盖现有条目',
  keep_existing: '保留现有条目',
}

const VAULT_PAGE_SIZE = 12
const VAULT_FETCH_BATCH = 200

function isNetworkOrOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (axios.isAxiosError(err)) {
    if (err.response) return false
    return err.code === 'ERR_NETWORK' || err.code === 'ECONNABORTED' || !err.response
  }
  return err instanceof TypeError
}

function getStatsCountForFilter(stats: VaultStatsOut | null, filter: VaultFilterKind): number | null {
  if (!stats) return null
  if (filter === 'all') return stats.total_items
  if (filter === 'document') {
    return (stats.by_kind?.document ?? 0) + (stats.by_kind?.textbook_excerpt ?? 0)
  }
  return stats.by_kind?.[filter] ?? 0
}

function isProjectedItem(item: Pick<PersonalVaultItemOut, 'kind' | 'source_type'>): boolean {
  if (item.source_type === 'upload' || item.source_type === 'excerpt') return false
  return item.kind !== 'document' && item.kind !== 'textbook_excerpt'
}

function formatDateTime(raw: string | null | undefined): string {
  if (!raw) return '尚未同步'
  const iso = /Z$|[+-]\d\d:\d\d$/.test(raw) ? raw : `${raw}Z`
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return raw
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function partitionMemories(list: PersonalMemoryOut[]): PersonalMemoryListOut {
  const active: PersonalMemoryOut[] = []
  const candidates: PersonalMemoryOut[] = []
  const paused: PersonalMemoryOut[] = []
  for (const m of list) {
    if (m.status === 'active') active.push(m)
    else if (m.status === 'candidate') candidates.push(m)
    else if (m.status === 'paused') paused.push(m)
  }
  return { active, candidates, paused }
}

function matchesFilterKind(kind: VaultItemKind, filter: VaultFilterKind): boolean {
  if (filter === 'all') return true
  if (filter === 'document') return kind === 'document' || kind === 'textbook_excerpt'
  return kind === filter
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function cleanInlineSnippet(raw: string): string {
  if (!raw) return ''
  let s = raw
    // Strip Markdown ATX headings, inline code backticks (including unclosed trailing ones) & page markers
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/(?:^|\s)#{1,6}\s+/g, ' ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/`/g, '')
    .replace(/\[第\s*\d+\s*页\]\s*/g, '')
  // Format legacy JSON array options like ["1 : 4", "1 : 2"] into readable options
  s = s.replace(/\[(?:\s*"[^"\n]{1,80}"\s*,?){2,6}\]/g, (arrText) => {
    try {
      const parsed = JSON.parse(arrText)
      if (Array.isArray(parsed) && parsed.length >= 2) {
        const letters = 'ABCDEF'
        return parsed
          .map((v, i) => `${letters[i] ?? i + 1}. ${String(v).trim()}`)
          .join('  ')
      }
    } catch {
      // Keep original text on parse failure
    }
    return arrText
  })
  s = s.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim()
  // Trim trailing unclosed $$... or $... display/inline math caused by 200-char server snippet truncation
  const ddParts = s.split('$$')
  if (ddParts.length % 2 === 0) {
    s = ddParts.slice(0, -1).join('$$').trimEnd() + '…'
  }
  const withoutDd = s.replace(/\$\$[\s\S]*?\$\$/g, '')
  const singleDollars = (withoutDd.match(/(?<!\\)\$/g) || []).length
  if (singleDollars % 2 === 1) {
    const lastIdx = s.lastIndexOf('$')
    if (lastIdx >= 0) {
      s = s.slice(0, lastIdx).trimEnd() + '…'
    }
  }
  return s
}

function HighlightedSnippet({ text, query, isServerHtml = false }: { text: string; query: string; isServerHtml?: boolean }) {
  const raw = (text || '').trim()
  if (!raw) return null

  // Handle SQLite FTS5 `<mark>...</mark>` markers safely without dangerouslySetInnerHTML
  if (/<mark>/i.test(raw) || isServerHtml) {
    const parts = raw.split(/(<mark>[\s\S]*?<\/mark>)/gi)
    return (
      <>
        {parts.map((part, idx) => {
          const match = /^<mark>([\s\S]*?)<\/mark>$/i.exec(part)
          if (match) {
            return (
              <mark key={idx} className="vault-highlight">
                <MathText text={decodeHtmlEntities(match[1])} />
              </mark>
            )
          }
          const cleaned = cleanInlineSnippet(decodeHtmlEntities(part))
          return cleaned ? <MathText key={idx} text={cleaned} /> : null
        })}
      </>
    )
  }

  const cleanedRaw = cleanInlineSnippet(raw)
  const terms = query
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)

  if (terms.length === 0) {
    return <MathText text={cleanedRaw} />
  }

  const regex = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi')
  const segments = cleanedRaw.split(regex)
  const lowerTerms = new Set(terms.map((t) => t.toLowerCase()))

  return (
    <>
      {segments.map((seg, idx) =>
        lowerTerms.has(seg.toLowerCase()) ? (
          <mark key={idx} className="vault-highlight">
            <MathText text={seg} />
          </mark>
        ) : (
          <MathText key={idx} text={seg} />
        ),
      )}
    </>
  )
}

function buildLearnCitationUrl(itemId: string, subject: string | null | undefined, chunkId?: string): string {
  const params = new URLSearchParams()
  params.set('vault_item', itemId)
  if (chunkId) params.set('vault_chunk', chunkId)
  params.set('subject', subject || 'physics')
  return `/learn?${params.toString()}`
}

export default function PersonalVaultPage() {
  const { user, notify, offline } = useWorkspace()
  const location = useLocation()
  const navigate = useNavigate()

  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const searchComposingRef = useRef(false)
  const searchSeqRef = useRef(0)
  const drawerReqSeqRef = useRef(0)
  const vaultLoadSeqRef = useRef(0)
  const serverOffsetRef = useRef(0)
  const uploadTitleManualRef = useRef(false)
  const lastAutoUploadTitleRef = useRef('')
  const uploadFileInputRef = useRef<HTMLInputElement | null>(null)
  const importFileInputRef = useRef<HTMLInputElement | null>(null)
  const itemsRef = useRef<PersonalVaultItemOut[]>([])
  const handledDeepLinkRef = useRef<string>('')

  // Core data state
  const [items, setItems] = useState<PersonalVaultItemOut[]>([])
  const [savingPermissions, setSavingPermissions] = useState<Set<string>>(new Set())
  itemsRef.current = items
  const [stats, setStats] = useState<VaultStatsOut | null>(null)
  const [memories, setMemories] = useState<PersonalMemoryListOut>({
    active: [],
    candidates: [],
    paused: [],
  })
  const [profile, setProfile] = useState<LearnerProfileOut | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMoreItems, setLoadingMoreItems] = useState(false)
  const [hasMoreFromServer, setHasMoreFromServer] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [usingOfflineData, setUsingOfflineData] = useState(false)

  // Offline mirror state
  const [mirrorOpen, setMirrorOpen] = useState(false)
  const [mirrorSyncing, setMirrorSyncing] = useState(false)
  const [mirrorSyncedAt, setMirrorSyncedAt] = useState<string | null>(null)
  const [mirrorCachedCount, setMirrorCachedCount] = useState(0)
  const [mirrorSyncError, setMirrorSyncError] = useState('')

  // Search & filter state
  const [filterKind, setFilterKind] = useState<VaultFilterKind>('all')
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchHits, setSearchHits] = useState<VaultSearchHitOut[]>([])
  const [searchTotal, setSearchTotal] = useState(0)
  const [searchOfflineFallback, setSearchOfflineFallback] = useState(false)
  const [searchError, setSearchError] = useState('')

  // Chunk inspector drawer state
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerLoading, setDrawerLoading] = useState(false)
  const [drawerError, setDrawerError] = useState('')
  const [drawerItem, setDrawerItem] = useState<PersonalVaultItemDetailOut | null>(null)
  const [focusedChunkId, setFocusedChunkId] = useState<string | null>(null)

  // Add private material modal state
  const [addOpen, setAddOpen] = useState(false)
  const [addTab, setAddTab] = useState<AddModalTab>('upload')
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadDragging, setUploadDragging] = useState(false)
  const [uploadTitle, setUploadTitle] = useState('')
  const [excerptTitle, setExcerptTitle] = useState('')
  const [excerptContent, setExcerptContent] = useState('')
  const [addSubject, setAddSubject] = useState<SubjectChoice>('none')
  const [addAllowAi, setAddAllowAi] = useState(true)
  const [addSubmitting, setAddSubmitting] = useState(false)

  // Backup & migration modal state
  const [backupOpen, setBackupOpen] = useState(false)
  const [backupTab, setBackupTab] = useState<BackupModalTab>('export')
  const [exportFormat, setExportFormat] = useState<ExportFormat>('db')
  const [exporting, setExporting] = useState(false)
  const [lastExport, setLastExport] = useState<VaultExportOut | null>(null)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [previewingImport, setPreviewingImport] = useState(false)
  const [importPreview, setImportPreview] = useState<VaultImportPreviewOut | null>(null)
  const [committingImport, setCommittingImport] = useState(false)
  const [importCommitResult, setImportCommitResult] = useState<VaultImportCommitOut | null>(null)

  // Memory inline form & editing state
  const [showAddMemory, setShowAddMemory] = useState(false)
  const [newMemKind, setNewMemKind] = useState<MemoryKind>('preference')
  const [newMemSubject, setNewMemSubject] = useState<SubjectChoice>('none')
  const [newMemContent, setNewMemContent] = useState('')
  const [savingNewMemory, setSavingNewMemory] = useState(false)

  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null)
  const [editingMemoryContent, setEditingMemoryContent] = useState('')
  const [editingMemoryKind, setEditingMemoryKind] = useState<MemoryKind>('preference')
  const [editingMemoryApprove, setEditingMemoryApprove] = useState(false)
  const [busyMemoryId, setBusyMemoryId] = useState<string | null>(null)

  // Profile updating state
  const [savingProfile, setSavingProfile] = useState(false)

  const refreshMirrorMetadata = useCallback(async () => {
    const snap = await readOfflineVault(user.id)
    setMirrorSyncedAt(snap.syncedAt)
    setMirrorCachedCount(snap.items.length + snap.memories.length)
  }, [user.id])

  const triggerMirrorSync = useCallback(
    async (silent = true) => {
      if (offline) return
      setMirrorSyncing(true)
      setMirrorSyncError('')
      try {
        const res = await syncOfflineMirror(user.id)
        const snap = await readOfflineVault(user.id)
        setMirrorSyncedAt(res.cancelled ? snap.syncedAt : (snap.syncedAt ?? res.syncedAt))
        setMirrorCachedCount(snap.items.length + snap.memories.length)
        setMirrorSyncError('')
        if (!silent && !res.cancelled) {
          notify(`离线镜像已同步（更新 ${res.syncedCount} 条）`)
        }
      } catch (err) {
        const msg = errorMessage(err)
        setMirrorSyncError(msg)
        if (!silent) {
          notify(msg, 'error')
        }
      } finally {
        setMirrorSyncing(false)
      }
    },
    [notify, offline, user.id],
  )

  const loadVaultAll = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++vaultLoadSeqRef.current
      if (!opts?.silent) {
        setLoading(true)
      }
      setLoadError('')

      try {
        const [itemsRes, statsRes, memRes, profRes] = await Promise.all([
          api.get<PersonalVaultItemOut[] | { items: PersonalVaultItemOut[] }>('/api/vault/items', {
            params: { limit: VAULT_FETCH_BATCH, offset: 0 },
          }),
          api.get<VaultStatsOut>('/api/vault/stats').catch(() => null),
          api.get<PersonalMemoryListOut>('/api/personal/memories'),
          api.get<LearnerProfileOut>('/api/personal/profile'),
        ])
        if (seq !== vaultLoadSeqRef.current) return

        const nextItems = Array.isArray(itemsRes.data)
          ? itemsRes.data
          : Array.isArray(itemsRes.data?.items)
            ? itemsRes.data.items
            : []

        const nextStats = statsRes?.data ?? null
        serverOffsetRef.current = nextItems.length
        setHasMoreFromServer(
          nextItems.length >= VAULT_FETCH_BATCH &&
            (!nextStats || nextItems.length < nextStats.total_items),
        )
        setItems(nextItems)
        setStats(nextStats)
        setMemories({
          active: Array.isArray(memRes.data?.active) ? memRes.data.active : [],
          candidates: Array.isArray(memRes.data?.candidates) ? memRes.data.candidates : [],
          paused: Array.isArray(memRes.data?.paused) ? memRes.data.paused : [],
        })
        setProfile(profRes.data)
        setUsingOfflineData(false)

        if (profRes.data?.offline_mirror_enabled) {
          void triggerMirrorSync(true)
        } else {
          await clearOfflineMirror(user.id)
          setMirrorSyncedAt(null)
          setMirrorCachedCount(0)
          setMirrorSyncError('')
        }
      } catch (err) {
        if (seq !== vaultLoadSeqRef.current) return
        const fallback = await readOfflineVault(user.id)
        if (seq !== vaultLoadSeqRef.current) return
        if (fallback.items.length > 0 || fallback.memories.length > 0 || fallback.profile) {
          serverOffsetRef.current = fallback.items.length
          setHasMoreFromServer(false)
          setItems(fallback.items)
          setMemories(partitionMemories(fallback.memories))
          setProfile(fallback.profile)
          setMirrorSyncedAt(fallback.syncedAt)
          setMirrorCachedCount(fallback.items.length + fallback.memories.length)
          setUsingOfflineData(true)
          setLoadError('')
        } else {
          setLoadError(errorMessage(err))
        }
      } finally {
        if (seq === vaultLoadSeqRef.current) {
          setLoading(false)
        }
      }
    },
    [triggerMirrorSync, user.id],
  )

  useEffect(() => {
    void loadVaultAll()
    void refreshMirrorMetadata()
  }, [loadVaultAll, refreshMirrorMetadata])

  // Open chunk inspector when deep-linked via /me/vault?item=<id>
  const openItemDrawer = useCallback(
    async (itemId: string, highlightChunkId?: string | null) => {
      const seq = ++drawerReqSeqRef.current
      setDrawerOpen(true)
      setDrawerLoading(true)
      setDrawerError('')
      setFocusedChunkId(highlightChunkId ?? null)

      try {
        const { data } = await api.get<PersonalVaultItemDetailOut>(
          `/api/vault/items/${encodeURIComponent(itemId)}`,
        )
        if (seq !== drawerReqSeqRef.current) return
        setDrawerItem(data)
      } catch (err) {
        if (seq !== drawerReqSeqRef.current) return
        const fallbackItem = itemsRef.current.find((it) => it.id === itemId)
        if (fallbackItem) {
          setDrawerItem({
            ...fallbackItem,
            chunks: [
              {
                id: `offline:${fallbackItem.id}`,
                item_id: fallbackItem.id,
                item_title: fallbackItem.title,
                item_kind: fallbackItem.kind,
                subject: fallbackItem.subject,
                ordinal: 1,
                text: fallbackItem.snippet || '当前处于离线只读镜像模式，完整全文片段将在重新联网后加载。',
                page_start: null,
                page_end: null,
                section_title: '本地离线摘要',
                locator: {},
              },
            ],
          })
          setDrawerError('当前未连接服务，仅展示本地镜像摘要。')
        } else {
          setDrawerItem(null)
          setDrawerError(errorMessage(err))
        }
      } finally {
        if (seq === drawerReqSeqRef.current) {
          setDrawerLoading(false)
        }
      }
    },
    [],
  )

  useEffect(() => {
    if (location.hash === '#memories') {
      document.getElementById('vault-memories-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    const params = new URLSearchParams(location.search)
    const itemId = params.get('item')
    const chunkId = params.get('chunk')
    const key = itemId ? `${itemId}::${chunkId ?? ''}` : ''
    if (itemId && handledDeepLinkRef.current !== key) {
      handledDeepLinkRef.current = key
      void openItemDrawer(itemId, chunkId)
    } else if (!itemId) {
      handledDeepLinkRef.current = ''
    }
  }, [location.hash, location.search, openItemDrawer])

  // Global `/` shortcut scoped strictly to visible PersonalVaultPage
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.key === 'Process') return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (!rootRef.current || rootRef.current.closest('[hidden]')) return
      const target = e.target as HTMLElement | null
      if (target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      if (e.key === '/' && !inEditable) {
        e.preventDefault()
        e.stopPropagation()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])

  // Instant FTS5 search with 220ms debounce + IndexedDB offline fallback
  const executeSearch = useCallback(
    async (rawQuery: string, kind: VaultFilterKind) => {
      const trimmed = rawQuery.trim()
      const seq = ++searchSeqRef.current
      if (!trimmed) {
        setSearching(false)
        setSearchHits([])
        setSearchTotal(0)
        setSearchError('')
        setSearchOfflineFallback(false)
        return
      }

      setSearching(true)
      setSearchError('')

      const runOfflineFallback = async () => {
        const offlineHits = await searchOfflineVault(user.id, trimmed)
        const filtered = offlineHits.filter((h) => matchesFilterKind(h.kind, kind))
        if (seq !== searchSeqRef.current) return
        setSearchHits(filtered)
        setSearchTotal(filtered.length)
        setSearchOfflineFallback(true)
        setSearching(false)
      }

      if (offline || usingOfflineData) {
        await runOfflineFallback()
        return
      }

      try {
        const params: Record<string, string> = { q: trimmed }
        if (kind !== 'all' && kind !== 'document') {
          params.kind = kind
        }
        const { data } = await api.get<VaultSearchResponseOut>('/api/vault/search', { params })
        if (seq !== searchSeqRef.current) return
        const rawHits = Array.isArray(data?.hits) ? data.hits : []
        const hits = kind === 'document' ? rawHits.filter((h) => matchesFilterKind(h.kind, kind)) : rawHits
        setSearchHits(hits)
        setSearchTotal(kind === 'document' ? hits.length : typeof data?.total === 'number' ? data.total : hits.length)
        setSearchOfflineFallback(false)
        setSearching(false)
      } catch (err) {
        if (seq !== searchSeqRef.current) return
        if (isNetworkOrOfflineError(err)) {
          try {
            await runOfflineFallback()
            return
          } catch {
            if (seq !== searchSeqRef.current) return
          }
        }
        setSearchOfflineFallback(false)
        setSearchHits([])
        setSearchTotal(0)
        setSearchError(errorMessage(err))
        setSearching(false)
      }
    },
    [offline, user.id, usingOfflineData],
  )

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      searchSeqRef.current += 1
      setSearching(false)
      setSearchHits([])
      setSearchTotal(0)
      setSearchError('')
      setSearchOfflineFallback(false)
      return
    }
    const timer = window.setTimeout(() => {
      void executeSearch(query, filterKind)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [executeSearch, filterKind, query])

  const [visibleLimit, setVisibleLimit] = useState(VAULT_PAGE_SIZE)

  useEffect(() => {
    setVisibleLimit(VAULT_PAGE_SIZE)
  }, [filterKind])

  const filteredItems = useMemo(
    () => items.filter((item) => matchesFilterKind(item.kind, filterKind)),
    [filterKind, items],
  )
  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit],
  )

  const totalChunks = useMemo(
    () => stats?.total_chunks ?? items.reduce((acc, it) => acc + (it.chunk_count || 0), 0),
    [items, stats],
  )

  const isSearchingMode = query.trim().length > 0
  const offlineMirrorEnabled = profile?.offline_mirror_enabled ?? true
  const readOnlyMode = offline || usingOfflineData

  const expectedFilterTotal = useMemo(() => {
    const statsCount = !readOnlyMode ? getStatsCountForFilter(stats, filterKind) : null
    if (statsCount !== null) return Math.max(filteredItems.length, statsCount)
    return filteredItems.length
  }, [filteredItems.length, filterKind, readOnlyMode, stats])

  const canLoadMore =
    filteredItems.length > visibleLimit ||
    (!readOnlyMode && hasMoreFromServer && (!stats || expectedFilterTotal > visibleItems.length))

  const remainingItemsCount = Math.max(0, expectedFilterTotal - visibleItems.length)

  const handleLoadMoreItems = useCallback(async () => {
    const nextVisible = visibleLimit + VAULT_PAGE_SIZE
    setVisibleLimit(nextVisible)

    if (readOnlyMode || !hasMoreFromServer || loadingMoreItems) return
    if (filteredItems.length >= nextVisible) return

    const loadSeq = vaultLoadSeqRef.current
    setLoadingMoreItems(true)
    try {
      let currentItems = itemsRef.current
      let nextOffset = serverOffsetRef.current
      let serverHasMore = true
      let matchingCount = currentItems.filter((it) => matchesFilterKind(it.kind, filterKind)).length

      // Fetch subsequent backend pages via offset until we satisfy nextVisible or exhaust server items
      while (matchingCount < nextVisible && serverHasMore) {
        const { data } = await api.get<PersonalVaultItemOut[] | { items: PersonalVaultItemOut[] }>(
          '/api/vault/items',
          {
            params: { limit: VAULT_FETCH_BATCH, offset: nextOffset },
          },
        )
        if (loadSeq !== vaultLoadSeqRef.current) return
        const batch = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []
        nextOffset += batch.length
        serverHasMore = batch.length >= VAULT_FETCH_BATCH

        if (batch.length > 0) {
          const seen = new Set(currentItems.map((it) => it.id))
          const uniqueAdded = batch.filter((it) => !seen.has(it.id))
          if (uniqueAdded.length === 0) {
            serverHasMore = false
            break
          }
          currentItems = [...currentItems, ...uniqueAdded]
          matchingCount = currentItems.filter((it) => matchesFilterKind(it.kind, filterKind)).length
        } else {
          serverHasMore = false
        }
      }

      if (loadSeq !== vaultLoadSeqRef.current) return
      serverOffsetRef.current = nextOffset
      setItems(currentItems)
      setHasMoreFromServer(
        serverHasMore && (!stats || currentItems.length !== stats.total_items),
      )
    } catch (err) {
      if (loadSeq === vaultLoadSeqRef.current) {
        notify(errorMessage(err), 'error')
      }
    } finally {
      if (loadSeq === vaultLoadSeqRef.current) {
        setLoadingMoreItems(false)
      }
    }
  }, [
    filteredItems.length,
    filterKind,
    hasMoreFromServer,
    loadingMoreItems,
    notify,
    readOnlyMode,
    stats,
    visibleLimit,
  ])

  // Actions: Vault item toggle allow_ai
  const handleToggleItemAllowAi = async (item: PersonalVaultItemOut) => {
    if (readOnlyMode) {
      notify('当前处于离线只读模式，恢复连接后可调整 AI 检索权限。', 'error')
      return
    }
    if (savingPermissions.has(item.id)) return
    const nextVal = !item.allow_ai
    setSavingPermissions(prev => new Set(prev).add(item.id))
    try {
      const { data } = await api.patch<PersonalVaultItemOut>(
        `/api/vault/items/${encodeURIComponent(item.id)}`,
        { allow_ai: nextVal },
      )
      setItems((prev) => prev.map((it) => (it.id === item.id ? data : it)))
      setDrawerItem(prev => prev?.id === item.id ? { ...prev, allow_ai: data.allow_ai } : prev)
      setSearchHits(prev => prev.map(hit => hit.item_id === item.id ? { ...hit, allow_ai: data.allow_ai } : hit))
      notify(nextVal ? '已允许 AI 导师检索此条目' : '已设为仅自留（AI 不再检索）')
      if (offlineMirrorEnabled) void triggerMirrorSync(true)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setSavingPermissions(prev => {
        const next = new Set(prev)
        next.delete(item.id)
        return next
      })
    }
  }

  // Actions: Remove / Delete Vault Item
  const handleRemoveItem = async (item: PersonalVaultItemOut) => {
    if (readOnlyMode) {
      notify('当前处于离线只读模式，无法执行删除操作。', 'error')
      return
    }
    const projected = isProjectedItem(item)
    const ok = await confirmAction({
      title: projected ? `从知识库索引移除「${item.title}」？` : `删除私有资料「${item.title}」？`,
      description: projected
        ? '仅将其移出个人知识库检索索引，不会删除你的原始笔记、错题、闪卡或知识图谱记录。'
        : '将永久删除这份私有资料文件及其所有检索片段，且无法恢复。',
      confirmLabel: projected ? '移出索引' : '确认删除',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!ok) return

    try {
      await api.delete(`/api/vault/items/${encodeURIComponent(item.id)}`)
      serverOffsetRef.current = Math.max(0, serverOffsetRef.current - 1)
      setItems((prev) => prev.filter((it) => it.id !== item.id))
      setSearchHits((prev) => prev.filter((h) => h.item_id !== item.id))
      setStats((prev) => {
        if (!prev) return prev
        const prevKindCount = prev.by_kind?.[item.kind] ?? 0
        return {
          ...prev,
          total_items: Math.max(0, prev.total_items - 1),
          total_chunks: Math.max(0, prev.total_chunks - (item.chunk_count || 0)),
          by_kind: {
            ...prev.by_kind,
            [item.kind]: Math.max(0, prevKindCount - 1),
          },
        }
      })
      void api
        .get<VaultStatsOut>('/api/vault/stats')
        .then(({ data }) => setStats(data))
        .catch(() => {})
      if (drawerItem?.id === item.id) {
        setDrawerOpen(false)
        setDrawerItem(null)
      }
      notify(projected ? '已从知识库索引移除（原记录未受影响）' : '已删除私有资料')
      if (offlineMirrorEnabled) void triggerMirrorSync(true)
    } catch (err) {
      notify(errorMessage(err), 'error')
    }
  }

  // Actions: Open search hit origin
  const handleOpenHitOrigin = (hit: VaultSearchHitOut) => {
    const target = hit.deep_link || deriveVaultDeepLink(hit.kind, hit.source_key, hit.item_id, hit.subject)
    if (hit.kind === 'document' || hit.kind === 'textbook_excerpt' || target.startsWith('/me/vault')) {
      if (hit.kind === 'memory') {
        document.getElementById('vault-memories-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
      void openItemDrawer(hit.item_id, hit.chunk_id)
      return
    }
    navigate(target)
  }

  // Actions: Upload file or create excerpt
  const resetAddForm = () => {
    setUploadFile(null)
    setUploadTitle('')
    uploadTitleManualRef.current = false
    lastAutoUploadTitleRef.current = ''
    setExcerptTitle('')
    setExcerptContent('')
    setAddSubject('none')
    setAddAllowAi(true)
  }

  const applySelectedUploadFile = (file: File) => {
    const nextAutoTitle = file.name.replace(/\.[^.]+$/, '')
    setUploadFile(file)
    if (
      !uploadTitleManualRef.current ||
      !uploadTitle.trim() ||
      uploadTitle === lastAutoUploadTitleRef.current
    ) {
      setUploadTitle(nextAutoTitle)
      lastAutoUploadTitleRef.current = nextAutoTitle
      uploadTitleManualRef.current = false
    }
  }

  const handleDropFile = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setUploadDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) {
      applySelectedUploadFile(file)
    }
  }

  const handleSelectUploadFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      applySelectedUploadFile(file)
    }
    e.target.value = ''
  }

  const handleSubmitAddMaterial = async () => {
    if (addSubmitting) return
    const subjectVal = addSubject === 'none' ? null : addSubject

    if (addTab === 'upload') {
      if (!uploadFile) {
        notify('请先选择要导入的 PDF、DOCX、Markdown、TXT 或图片文件。', 'error')
        return
      }
      setAddSubmitting(true)
      try {
        const formData = new FormData()
        formData.append('file', uploadFile)
        if (uploadTitle.trim()) formData.append('title', uploadTitle.trim())
        if (subjectVal) formData.append('subject', subjectVal)
        formData.append('allow_ai', String(addAllowAi))
        formData.append('offline_allowed', 'true')

        const { data: uploaded } = await api.post<PersonalVaultItemOut>('/api/vault/upload', formData, {
          timeout: 0,
        })
        if (uploaded.index_status === 'pending_ocr') {
          notify('图片原件已保存（文字待识别，当前可按标题检索）')
        } else {
          notify('私有资料已导入并完成索引')
        }
        setAddOpen(false)
        resetAddForm()
        await loadVaultAll({ silent: true })
      } catch (err) {
        notify(errorMessage(err), 'error')
      } finally {
        setAddSubmitting(false)
      }
      return
    }

    const title = excerptTitle.trim()
    const content = excerptContent.trim()
    if (!title) {
      notify('请填写摘录标题。', 'error')
      return
    }
    if (!content) {
      notify('请输入摘录正文或公式内容。', 'error')
      return
    }
    setAddSubmitting(true)
    try {
      await api.post<PersonalVaultItemOut>('/api/vault/excerpts', {
        title,
        content,
        text: content,
        subject: subjectVal,
        allow_ai: addAllowAi,
        offline_allowed: true,
      })
      notify('快捷摘录已存入个人知识库')
      setAddOpen(false)
      resetAddForm()
      await loadVaultAll({ silent: true })
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setAddSubmitting(false)
    }
  }

  // Actions: Backup export & import
  const handleRunExport = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const { data } = await api.post<VaultExportOut>(
        '/api/vault/exports',
        { format: exportFormat },
        { timeout: 0 },
      )
      setLastExport(data)
      if (data.download_url) {
        await download(data.download_url, data.filename)
      }
      notify(`已导出 ${data.filename}`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setExporting(false)
    }
  }

  const handleSelectImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportFile(file)
    setImportPreview(null)
    setImportCommitResult(null)
    setPreviewingImport(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const { data } = await api.post<VaultImportPreviewOut>('/api/vault/imports/preview', formData, {
        timeout: 0,
      })
      setImportPreview(data)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setPreviewingImport(false)
    }
  }

  const handleCommitImport = async () => {
    if (!importPreview || !importPreview.valid || committingImport) return
    setCommittingImport(true)
    try {
      const { data } = await api.post<VaultImportCommitOut>(
        `/api/vault/imports/${encodeURIComponent(importPreview.import_id)}/commit`,
        { strategy: 'merge' },
        { timeout: 0 },
      )
      setImportCommitResult(data)
      notify(data.message || '个人知识库恢复完成')
      await loadVaultAll({ silent: true })
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setCommittingImport(false)
    }
  }

  // Actions: Learner profile updates
  const patchProfile = async (patch: LearnerProfileUpdate, okMessage?: string) => {
    if (readOnlyMode) {
      notify('当前处于离线只读模式，恢复联网后可保存设置。', 'error')
      return
    }
    const prev = profile
    if (prev) {
      setProfile({ ...prev, ...patch })
    }
    setSavingProfile(true)
    try {
      const { data } = await api.patch<LearnerProfileOut>('/api/personal/profile', patch)
      setProfile(data)
      if (patch.offline_mirror_enabled === false) {
        await clearOfflineMirror(user.id)
        setMirrorSyncedAt(null)
        setMirrorCachedCount(0)
        setMirrorSyncError('')
        notify('已关闭离线镜像并清空本机缓存')
      } else if (patch.offline_mirror_enabled === true) {
        notify('已开启离线镜像，正在同步…')
        void triggerMirrorSync(true)
      } else if (okMessage) {
        notify(okMessage)
      }
    } catch (err) {
      if (prev) setProfile(prev)
      notify(errorMessage(err), 'error')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleClearLocalMirror = async () => {
    const ok = await confirmAction({
      title: '清空当前账号的本地离线镜像？',
      description: '仅删除保存在本浏览器 IndexedDB 中的只读副本，云端/服务端个人知识库数据完全保留。',
      confirmLabel: '清空缓存',
      cancelLabel: '取消',
      tone: 'default',
    })
    if (!ok) return
    await clearOfflineMirror(user.id)
    setMirrorSyncedAt(null)
    setMirrorCachedCount(0)
    setMirrorSyncError('')
    notify('已清空本机离线镜像缓存')
  }

  // Actions: Personal Memories CRUD
  const handleCreateMemory = async () => {
    const content = newMemContent.trim()
    if (!content || savingNewMemory) return
    setSavingNewMemory(true)
    try {
      const { data } = await api.post<PersonalMemoryOut>('/api/personal/memories', {
        kind: newMemKind,
        content,
        subject: newMemSubject === 'none' ? null : newMemSubject,
      })
      setMemories((prev) => ({
        ...prev,
        active: [data, ...prev.active],
      }))
      setNewMemContent('')
      setShowAddMemory(false)
      notify('已添加至 AI 长期学习记忆')
      if (offlineMirrorEnabled) void triggerMirrorSync(true)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setSavingNewMemory(false)
    }
  }

  const applyMemoryUpdateLocal = (updated: PersonalMemoryOut) => {
    setMemories((prev) => {
      const combined = [...prev.active, ...prev.candidates, ...prev.paused].filter(
        (m) => m.id !== updated.id,
      )
      combined.unshift(updated)
      return partitionMemories(combined)
    })
  }

  const handlePatchMemory = async (
    mem: PersonalMemoryOut,
    patch: { status?: MemoryStatus; content?: string; kind?: MemoryKind },
    okMessage: string,
  ) => {
    if (readOnlyMode) {
      notify('离线模式下暂不支持编辑记忆。', 'error')
      return
    }
    setBusyMemoryId(mem.id)
    try {
      const { data } = await api.patch<PersonalMemoryOut>(
        `/api/personal/memories/${encodeURIComponent(mem.id)}`,
        patch,
      )
      applyMemoryUpdateLocal(data)
      if (editingMemoryId === mem.id) {
        setEditingMemoryId(null)
        setEditingMemoryApprove(false)
      }
      notify(okMessage)
      if (offlineMirrorEnabled) void triggerMirrorSync(true)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusyMemoryId(null)
    }
  }

  const handleDeleteMemory = async (mem: PersonalMemoryOut) => {
    if (readOnlyMode) {
      notify('离线模式下暂不支持删除记忆。', 'error')
      return
    }
    const ok = await confirmAction({
      title: '删除这条 AI 长期学习记忆？',
      description: '删除后，AI 导师在后续讲解与出题中将不再参考这条记录。',
      confirmLabel: '确认删除',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!ok) return
    setBusyMemoryId(mem.id)
    try {
      await api.delete(`/api/personal/memories/${encodeURIComponent(mem.id)}`)
      setMemories((prev) => ({
        active: prev.active.filter((m) => m.id !== mem.id),
        candidates: prev.candidates.filter((m) => m.id !== mem.id),
        paused: prev.paused.filter((m) => m.id !== mem.id),
      }))
      notify('已删除该条记忆')
      if (offlineMirrorEnabled) void triggerMirrorSync(true)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusyMemoryId(null)
    }
  }

  const startEditMemory = (mem: PersonalMemoryOut, approveOnSave = false) => {
    setEditingMemoryId(mem.id)
    setEditingMemoryContent(mem.content)
    setEditingMemoryKind(mem.kind)
    setEditingMemoryApprove(approveOnSave)
  }

  const mirrorStatus = useMemo(() => {
    if (readOnlyMode) return { dot: 'offline', label: '离线只读模式' }
    if (mirrorSyncing) return { dot: 'syncing', label: '正在同步镜像…' }
    if (!offlineMirrorEnabled) return { dot: 'muted', label: '离线镜像未开启' }
    if (mirrorSyncError) return { dot: 'offline', label: '离线同步失败' }
    if (!mirrorSyncedAt) return { dot: 'muted', label: '离线镜像待同步' }
    return { dot: 'synced', label: '离线镜像已同步' }
  }, [mirrorSyncError, mirrorSyncedAt, mirrorSyncing, offlineMirrorEnabled, readOnlyMode])

  const dailyBudgetValue: DailyBudgetOption = useMemo(() => {
    const mins = profile?.daily_minutes ?? 30
    if (mins <= 15) return '15'
    if (mins <= 30) return '30'
    if (mins <= 45) return '45'
    return '60'
  }, [profile?.daily_minutes])

  const allManagedMemories = useMemo(
    () => [...memories.active, ...memories.paused],
    [memories.active, memories.paused],
  )

  return (
    <div ref={rootRef} className="vault-page">
      {/* Top Utility Bar directly on cotton paper */}
      <div className="vault-toolbar">
        <div className="vault-search">
          <Search size={15} className="vault-search__icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="search"
            maxLength={300}
            value={query}
            aria-label="检索个人知识库与 AI 记忆"
            placeholder="检索我的私有资料、笔记、错题与 AI 记忆…"
            className="vault-search__input"
            onChange={(e) => setQuery(e.target.value)}
            onCompositionStart={() => {
              searchComposingRef.current = true
            }}
            onCompositionEnd={() => {
              searchComposingRef.current = false
            }}
            onKeyDown={(e) => {
              if (
                searchComposingRef.current ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229 ||
                e.key === 'Process'
              ) {
                return
              }
              if (e.key === 'Enter') {
                e.preventDefault()
                void executeSearch(query, filterKind)
              } else if (e.key === 'Escape') {
                if (query) {
                  e.preventDefault()
                  e.stopPropagation()
                  setQuery('')
                } else {
                  searchInputRef.current?.blur()
                }
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="vault-search__clear"
              aria-label="清空检索词"
              onClick={() => {
                setQuery('')
                searchInputRef.current?.focus()
              }}
            >
              <X size={14} />
            </button>
          ) : (
            <kbd className="vault-search__kbd" aria-hidden="true">
              /
            </kbd>
          )}
        </div>

        <div className="vault-toolbar__actions">
          <TactileButton
            variant="primary"
            size="sm"
            disabled={readOnlyMode}
            iconLeft={<Plus size={15} />}
            onClick={() => setAddOpen(true)}
          >
            导入私有资料
          </TactileButton>

          <TactileButton
            variant="outline"
            size="sm"
            disabled={readOnlyMode}
            iconLeft={<Database size={14} />}
            onClick={() => {
              setImportCommitResult(null)
              setBackupOpen(true)
            }}
          >
            备份与迁移
          </TactileButton>

          <OriginPopover
            open={mirrorOpen}
            onOpenChange={setMirrorOpen}
            side="bottom"
            align="end"
            sideOffset={8}
            contentClassName="vault-mirror-pop"
            ariaLabel="离线镜像状态与设置"
            trigger={
              <button type="button" className="vault-mirror-pill">
                <span
                  className={`vault-mirror-dot vault-mirror-dot--${mirrorStatus.dot}`}
                  aria-hidden="true"
                />
                <span>{mirrorStatus.label}</span>
              </button>
            }
          >
            <div className="vault-mirror-pop__title">
              <span>本地离线镜像</span>
              <span className="vault-section-meta">IndexedDB</span>
            </div>
            <p className="vault-mirror-pop__meta">
              仅保存在当前浏览器并按账号严格隔离。断网时仍可只读检索个人资料摘要、笔记索引与 AI 记忆。
            </p>

            <div className="vault-mirror-pop__row">
              <div className="vault-switch-row__copy">
                <span className="vault-switch-row__title">开启离线镜像同步</span>
                <span className="vault-switch-row__desc">关闭后会立即清除本机副本</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={offlineMirrorEnabled}
                aria-label="开启离线镜像同步"
                className="vault-switch"
                disabled={readOnlyMode || savingProfile}
                onClick={() =>
                  void patchProfile({ offline_mirror_enabled: !offlineMirrorEnabled })
                }
              >
                <span className="vault-switch__thumb" />
              </button>
            </div>

            <div className="vault-mirror-pop__meta orrery-tabular" style={{ marginTop: 10 }}>
              <div>上次同步：{formatDateTime(mirrorSyncedAt)}</div>
              <div>本机缓存：{mirrorCachedCount} 条记录</div>
            </div>

            <div className="vault-mirror-pop__actions">
              <TactileButton
                variant="outline"
                size="xs"
                loading={mirrorSyncing}
                disabled={readOnlyMode || !offlineMirrorEnabled}
                iconLeft={<RefreshCw size={12} />}
                onClick={() => void triggerMirrorSync(false)}
              >
                立即同步
              </TactileButton>
              <TactileButton
                variant="ghost"
                size="xs"
                disabled={mirrorCachedCount === 0}
                iconLeft={<Trash2 size={12} />}
                onClick={() => void handleClearLocalMirror()}
              >
                清空缓存
              </TactileButton>
            </div>
          </OriginPopover>
        </div>
      </div>

      {/* Calm Offline Read-Only Banner */}
      {readOnlyMode && (
        <div className="vault-offline-banner" role="status">
          <span className="vault-offline-banner__copy">
            <CloudOff size={15} className="shrink-0" />
            <span>
              当前处于只读离线镜像模式（上次同步：{formatDateTime(mirrorSyncedAt)}），支持全文子串检索。
            </span>
          </span>
          <TactileButton
            variant="outline"
            size="xs"
            iconLeft={<RefreshCw size={12} />}
            onClick={() => void loadVaultAll()}
          >
            重试连接
          </TactileButton>
        </div>
      )}

      {loadError && <ErrorNotice error={loadError} retry={() => void loadVaultAll()} />}

      {loading && items.length === 0 && !loadError ? (
        <Loading />
      ) : (
        /* Balanced Two-Column Editorial Layout (58% / 42% on >=1024px) */
        <div className="vault-columns">
          {/* LEFT COLUMN (58%) — 个人知识库索引 */}
          <section className="vault-col vault-col--left" aria-labelledby="vault-index-heading">
            <div className="vault-section-head">
              <div className="vault-section-title-group">
                <h2 id="vault-index-heading" className="vault-section-heading">
                  个人知识库索引
                </h2>
              </div>
              <div className="flex items-center gap-3">
                <a
                  href="#vault-memories-section"
                  className="vault-mobile-jump"
                >
                  记忆与画像 ↓
                </a>
                <span className="vault-section-meta">
                  {!readOnlyMode && stats ? Math.max(stats.total_items, items.length) : items.length} 份资料 · {totalChunks} 片段
                </span>
              </div>
            </div>

            <div className="vault-filter-scroll">
              <SegmentedControl
                options={FILTER_OPTIONS}
                value={filterKind}
                onChange={setFilterKind}
                size="xs"
                tone="paper"
                layoutId="vault-kind-filter"
                ariaLabel="按资料类型筛选"
              />
            </div>

            {isSearchingMode ? (
              /* FTS5 Instant Search Mode */
              <div className="flex flex-col gap-3">
                <div className="vault-search-status">
                  <span>
                    {searching
                      ? '正在检索个人库…'
                      : `找到 ${searchTotal} 条相关片段${searchOfflineFallback ? '（来自本地离线镜像）' : ''}`}
                  </span>
                  {filterKind !== 'all' && !searching && (
                    <button
                      type="button"
                      className="vault-text-action"
                      onClick={() => setFilterKind('all')}
                    >
                      扩展至全部类型
                    </button>
                  )}
                </div>

                {searchError && <ErrorNotice error={searchError} />}

                {!searching && searchHits.length === 0 && !searchError ? (
                  <div className="vault-empty">
                    <Search size={24} />
                    <strong>未找到匹配片段</strong>
                    <span>
                      试试更简短的关键词、公式符号，或切换为「全部」类型进行检索。
                    </span>
                    <div className="row justify-center mt-1">
                      <TactileButton variant="outline" size="xs" onClick={() => setQuery('')}>
                        清空检索
                      </TactileButton>
                      {filterKind !== 'all' && (
                        <TactileButton
                          variant="subtle"
                          size="xs"
                          onClick={() => setFilterKind('all')}
                        >
                          检索全部类型
                        </TactileButton>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="vault-hit-list">
                    {searchHits.map((hit) => {
                      const tone = KIND_TONES[hit.kind] ?? 'indigo'
                      const locatorParts = [
                        hit.page_start
                          ? hit.page_end && hit.page_end !== hit.page_start
                            ? `第 ${hit.page_start}–${hit.page_end} 页`
                            : `第 ${hit.page_start} 页`
                          : null,
                        hit.section_title || null,
                      ].filter(Boolean)
                      return (
                        <article key={`${hit.item_id}:${hit.chunk_id}`} className="vault-hit">
                          <div className="vault-row__top">
                            <div className="vault-row__title-wrap">
                              <span
                                className={`vault-kind-dot vault-kind-dot--${hit.kind}`}
                                aria-hidden="true"
                              />
                              <h3 className="vault-row__title">
                                <MathText text={hit.title} />
                              </h3>
                            </div>
                            <div className="vault-row__badges">
                              <span className={`vault-chip vault-chip--${tone}`}>
                                {KIND_LABELS[hit.kind] ?? hit.kind}
                              </span>
                              {hit.subject && (
                                <span className="vault-chip">
                                  {SUBJECT_LABELS[hit.subject] ?? hit.subject}
                                </span>
                              )}
                            </div>
                          </div>

                          {locatorParts.length > 0 && (
                            <div className="vault-hit__locator">{locatorParts.join(' · ')}</div>
                          )}

                          <p className="vault-hit__snippet">
                            <HighlightedSnippet
                              text={hit.snippet}
                              query={query}
                              isServerHtml={!searchOfflineFallback}
                            />
                          </p>

                          <div className="vault-row__foot" style={{ paddingLeft: 0 }}>
                            <span className="vault-row__meta">
                              {hit.allow_ai ? 'AI 可检索引用' : '仅自留'}
                            </span>
                            <div className="vault-row__actions">
                              <button
                                type="button"
                                className="vault-text-action"
                                onClick={() => handleOpenHitOrigin(hit)}
                              >
                                打开原处
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </button>
                              {hit.allow_ai && !savingPermissions.has(hit.item_id) && !readOnlyMode && <Link
                                to={buildLearnCitationUrl(hit.item_id, hit.subject, hit.chunk_id)}
                                className="vault-text-action"
                              >
                                用这份资料提问
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </Link>}
                            </div>
                          </div>
                        </article>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : filteredItems.length === 0 ? (
              /* Calm Empty State */
              <div className="vault-empty">
                <div className="study-print"><Engraving instrument="books" /></div>
                <strong>
                  {filterKind === 'all' ? '个人知识库尚无收录' : `暂无「${FILTER_OPTIONS.find((o) => o.value === filterKind)?.label}」记录`}
                </strong>
                <span>
                  {filterKind === 'all'
                    ? '上传讲义、试卷、公式摘录，或者平时记的笔记与错题，都会自动收进这里。'
                    : '可以切换其他分类，或直接导入一份新的学习资料。'}
                </span>
                {!readOnlyMode && hasMoreFromServer && expectedFilterTotal > 0 ? (
                  <TactileButton
                    variant="outline"
                    size="sm"
                    loading={loadingMoreItems}
                    onClick={() => void handleLoadMoreItems()}
                  >
                    加载更多条目（还有 {expectedFilterTotal} 条）
                  </TactileButton>
                ) : (
                  !readOnlyMode &&
                  (filterKind === 'all' || filterKind === 'document') && (
                    <TactileButton
                      variant="primary"
                      size="sm"
                      iconLeft={<Plus size={14} />}
                      onClick={() => setAddOpen(true)}
                    >
                      导入私有资料
                    </TactileButton>
                  )
                )}
              </div>
            ) : (
              /* Editorial Hairline Index List */
              <div className="vault-list">
                {visibleItems.map((item) => {
                  const tone = KIND_TONES[item.kind] ?? 'indigo'
                  const projected = isProjectedItem(item)
                  const previewSnippet = cleanInlineSnippet(item.snippet || '')
                  return (
                    <article key={item.id} className="vault-row">
                      <div className="vault-row__top">
                        <div className="vault-row__title-wrap">
                          <span
                            className={`vault-kind-dot vault-kind-dot--${item.kind}`}
                            aria-hidden="true"
                          />
                          <h3 className="vault-row__title">
                            <MathText text={cleanInlineSnippet(item.title)} />
                          </h3>
                        </div>
                        <div className="vault-row__badges">
                          <span className={`vault-chip vault-chip--${tone}`}>
                            {KIND_LABELS[item.kind] ?? item.kind}
                          </span>
                          {item.subject && (
                            <span className="vault-chip">
                              {SUBJECT_LABELS[item.subject] ?? item.subject}
                            </span>
                          )}
                        </div>
                      </div>

                      {previewSnippet && (
                        <p className="vault-row__snippet">
                          <MathText text={previewSnippet} />
                        </p>
                      )}

                      <div className="vault-row__foot">
                        <div className="vault-row__meta">
                          <span>{item.chunk_count} 片段</span>
                          {item.citation_count > 0 && <span>被引用 {item.citation_count} 次</span>}
                          <span>更新于 {formatDateTime(item.updated_at)}</span>
                        </div>

                        <div className="vault-row__actions">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={item.allow_ai}
                            className="vault-ai-pill"
                            disabled={readOnlyMode || savingPermissions.has(item.id)}
                            title={item.allow_ai ? '点击关闭 AI 导师检索' : '点击允许 AI 导师检索'}
                            onClick={() => void handleToggleItemAllowAi(item)}
                          >
                            <BookMarked size={11} aria-hidden="true" />
                            <span>{savingPermissions.has(item.id) ? '正在保存…' : item.allow_ai ? 'AI 可读' : '仅自留'}</span>
                          </button>

                          <button
                            type="button"
                            className="vault-text-action"
                            onClick={() => void openItemDrawer(item.id)}
                          >
                            <Eye size={13} aria-hidden="true" />
                            查看片段
                          </button>

                          {item.allow_ai && !savingPermissions.has(item.id) && !readOnlyMode && <Link
                            to={buildLearnCitationUrl(item.id, item.subject)}
                            className="vault-text-action"
                          >
                            用这份资料提问
                            <ArrowUpRight size={13} aria-hidden="true" />
                          </Link>}

                          <button
                            type="button"
                            className="vault-text-action vault-text-action--danger"
                            disabled={readOnlyMode}
                            onClick={() => void handleRemoveItem(item)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            {projected ? '移除' : '删除'}
                          </button>
                        </div>
                      </div>
                    </article>
                  )
                })}
                {canLoadMore && (
                  <div className="vault-load-more">
                    <TactileButton
                      variant="outline"
                      size="sm"
                      loading={loadingMoreItems}
                      onClick={() => void handleLoadMoreItems()}
                    >
                      {remainingItemsCount > 0
                        ? `展开更多条目（还有 ${remainingItemsCount} 条）`
                        : '加载更多条目'}
                    </TactileButton>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* RIGHT COLUMN (42%) — AI 长期学习记忆 + 个人学习画像与节奏 */}
          <aside className="vault-col vault-col--right" aria-label="AI 长期学习记忆与个人画像">
            {/* AI 长期学习记忆 */}
            <section
              id="vault-memories-section"
              className="flex flex-col gap-3"
              aria-labelledby="vault-memory-heading"
            >
              <div className="vault-section-head">
                <div className="vault-section-title-group">
                  <h2 id="vault-memory-heading" className="vault-section-heading">
                    AI 长期学习记忆
                  </h2>
                  <span className="vault-section-meta">透明可编辑</span>
                </div>
                <TactileButton
                  variant="outline"
                  size="xs"
                  disabled={readOnlyMode}
                  iconLeft={<Plus size={12} />}
                  onClick={() => setShowAddMemory((v) => !v)}
                >
                  {showAddMemory ? '收起' : '添加偏好/记忆'}
                </TactileButton>
              </div>

              {/* Candidate Memory Review Box (Warm Brass Accent) */}
              {memories.candidates.length > 0 && (
                <div className="vault-candidates-box" aria-label="待确认的记忆候选">
                  <div className="vault-candidates-box__head">
                    <span className="vault-candidates-box__title">
                      <BookMarked size={14} className="text-[var(--brass)]" aria-hidden="true" />
                      待确认的记忆候选（{memories.candidates.length}）
                    </span>
                    <span className="vault-section-meta">逐条把关</span>
                  </div>
                  <p className="vault-candidates-box__sub">
                    以下结论由 AI 导师从近期探究与错题中提炼，仅在你点击确认后才会在后续讲解中生效。
                  </p>

                  {memories.candidates.map((cand) => {
                    const meta = MEMORY_KIND_META[cand.kind] ?? MEMORY_KIND_META.preference
                    const isEditing = editingMemoryId === cand.id
                    const busy = busyMemoryId === cand.id
                    return (
                      <div key={cand.id} className="vault-candidate-item">
                        <div className="vault-memory-card__head">
                          <div className="vault-memory-card__tags">
                            <span className={`vault-chip vault-chip--${meta.tone}`}>
                              {meta.label}
                            </span>
                            {cand.subject && (
                              <span className="vault-chip">
                                {SUBJECT_LABELS[cand.subject] ?? cand.subject}
                              </span>
                            )}
                            <span className="vault-section-meta">
                              {ORIGIN_LABELS[cand.origin] ?? cand.origin}
                            </span>
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="flex flex-col gap-2">
                            <textarea
                              className="vault-textarea"
                              rows={3}
                              value={editingMemoryContent}
                              aria-label="编辑候选记忆内容"
                              onChange={(e) => setEditingMemoryContent(e.target.value)}
                            />
                            <div className="flex items-center justify-end gap-2">
                              <TactileButton
                                variant="ghost"
                                size="xs"
                                onClick={() => setEditingMemoryId(null)}
                              >
                                取消
                              </TactileButton>
                              <TactileButton
                                variant="brass"
                                size="xs"
                                loading={busy}
                                disabled={!editingMemoryContent.trim()}
                                iconLeft={<Check size={12} />}
                                onClick={() =>
                                  void handlePatchMemory(
                                    cand,
                                    {
                                      status: 'active',
                                      content: editingMemoryContent.trim(),
                                      kind: editingMemoryKind,
                                    },
                                    '已保存并启用该条学习记忆',
                                  )
                                }
                              >
                                保存并启用
                              </TactileButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="vault-memory-card__content">
                              <MathText text={cand.content} />
                            </p>
                            {cand.source_refs?.length > 0 && (
                              <div className="vault-memory-card__refs">
                                {cand.source_refs.map((ref) => (
                                  <span key={`${ref.kind}:${ref.id}`} className="vault-ref-chip">
                                    来源 · {ref.label}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <TactileButton
                                variant="brass"
                                size="xs"
                                loading={busy}
                                disabled={readOnlyMode}
                                iconLeft={<Check size={12} />}
                                onClick={() =>
                                  void handlePatchMemory(
                                    cand,
                                    { status: 'active' },
                                    '已确认启用该条长期记忆',
                                  )
                                }
                              >
                                确认启用
                              </TactileButton>
                              <TactileButton
                                variant="outline"
                                size="xs"
                                disabled={readOnlyMode || busy}
                                iconLeft={<PenLine size={12} />}
                                onClick={() => startEditMemory(cand, true)}
                              >
                                编辑后保留
                              </TactileButton>
                              <TactileButton
                                variant="ghost"
                                size="xs"
                                disabled={readOnlyMode || busy}
                                onClick={() =>
                                  void handlePatchMemory(
                                    cand,
                                    { status: 'rejected' },
                                    '已忽略该条候选记忆',
                                  )
                                }
                              >
                                忽略
                              </TactileButton>
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Inline Add Memory Form */}
              {showAddMemory && (
                <div className="vault-memory-form">
                  <div className="vault-memory-form__row">
                    <div className="vault-field-group">
                      <label className="vault-field-label" htmlFor="vault-new-mem-kind">
                        记忆类型
                      </label>
                      <SelectField
                        id="vault-new-mem-kind"
                        size="sm"
                        value={newMemKind}
                        onChange={(v) => setNewMemKind(v as MemoryKind)}
                        options={MEMORY_KIND_SELECT_OPTIONS}
                        ariaLabel="选择记忆类型"
                      />
                    </div>
                    <div className="vault-field-group">
                      <label className="vault-field-label" htmlFor="vault-new-mem-subject">
                        关联学科
                      </label>
                      <SelectField
                        id="vault-new-mem-subject"
                        size="sm"
                        value={newMemSubject}
                        onChange={(v) => setNewMemSubject(v as SubjectChoice)}
                        options={SUBJECT_SELECT_OPTIONS}
                        ariaLabel="选择关联学科"
                      />
                    </div>
                  </div>
                  <div className="vault-field-group">
                    <label className="vault-field-label" htmlFor="vault-new-mem-content">
                      记住什么？
                    </label>
                    <textarea
                      id="vault-new-mem-content"
                      className="vault-textarea"
                      rows={3}
                      placeholder="例如：遇到带电粒子在磁场中的边界问题时，先画圆心与临界轨迹再列几何方程。"
                      value={newMemContent}
                      onChange={(e) => setNewMemContent(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <TactileButton
                      variant="ghost"
                      size="xs"
                      onClick={() => setShowAddMemory(false)}
                    >
                      取消
                    </TactileButton>
                    <TactileButton
                      variant="primary"
                      size="xs"
                      loading={savingNewMemory}
                      disabled={!newMemContent.trim() || readOnlyMode}
                      onClick={() => void handleCreateMemory()}
                    >
                      保存到记忆账本
                    </TactileButton>
                  </div>
                </div>
              )}

              {/* Active & Paused Memory Ledger */}
              {allManagedMemories.length === 0 ? (
                <div className="vault-empty" style={{ padding: '24px 16px' }}>
                  <Layers size={22} />
                  <strong>还没有已生效的长期记忆</strong>
                  <span>
                    你可以手动写下解题偏好或常犯错因，AI 导师每次讲解都会尊重这些约定。
                  </span>
                </div>
              ) : (
                <div className="vault-memory-ledger">
                  {allManagedMemories.map((mem) => {
                    const meta = MEMORY_KIND_META[mem.kind] ?? MEMORY_KIND_META.preference
                    const paused = mem.status === 'paused'
                    const isEditing = editingMemoryId === mem.id
                    const busy = busyMemoryId === mem.id

                    return (
                      <article
                        key={mem.id}
                        className={
                          `vault-memory-card vault-memory-card--${mem.kind}` +
                          (paused ? ' vault-memory-card--paused' : '')
                        }
                      >
                        <div className="vault-memory-card__head">
                          <div className="vault-memory-card__tags">
                            <span className={`vault-chip vault-chip--${meta.tone}`}>
                              {meta.label}
                            </span>
                            {mem.subject && (
                              <span className="vault-chip">
                                {SUBJECT_LABELS[mem.subject] ?? mem.subject}
                              </span>
                            )}
                            <span className="vault-section-meta">
                              {ORIGIN_LABELS[mem.origin] ?? mem.origin}
                            </span>
                            {paused && <span className="vault-chip">已暂停</span>}
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="flex flex-col gap-2 pt-1">
                            <SelectField
                              size="sm"
                              value={editingMemoryKind}
                              onChange={(v) => setEditingMemoryKind(v as MemoryKind)}
                              options={MEMORY_KIND_SELECT_OPTIONS}
                              ariaLabel="修改记忆类型"
                            />
                            <textarea
                              className="vault-textarea"
                              rows={3}
                              value={editingMemoryContent}
                              aria-label="编辑记忆内容"
                              onChange={(e) => setEditingMemoryContent(e.target.value)}
                            />
                            <div className="flex items-center justify-end gap-2">
                              <TactileButton
                                variant="ghost"
                                size="xs"
                                onClick={() => setEditingMemoryId(null)}
                              >
                                取消
                              </TactileButton>
                              <TactileButton
                                variant="primary"
                                size="xs"
                                loading={busy}
                                disabled={!editingMemoryContent.trim()}
                                onClick={() =>
                                  void handlePatchMemory(
                                    mem,
                                    {
                                      content: editingMemoryContent.trim(),
                                      kind: editingMemoryKind,
                                      ...(editingMemoryApprove ? { status: 'active' } : {}),
                                    },
                                    '已更新学习记忆',
                                  )
                                }
                              >
                                保存
                              </TactileButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="vault-memory-card__content">
                              <MathText text={mem.content} />
                            </p>
                            {mem.source_refs?.length > 0 && (
                              <div className="vault-memory-card__refs">
                                {mem.source_refs.map((ref) => (
                                  <span key={`${ref.kind}:${ref.id}`} className="vault-ref-chip">
                                    {ref.label}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="vault-memory-card__actions">
                              <button
                                type="button"
                                className="vault-text-action"
                                disabled={readOnlyMode || busy}
                                onClick={() => startEditMemory(mem, false)}
                              >
                                <PenLine size={12} aria-hidden="true" />
                                编辑
                              </button>
                              <button
                                type="button"
                                className="vault-text-action"
                                disabled={readOnlyMode || busy}
                                onClick={() =>
                                  void handlePatchMemory(
                                    mem,
                                    { status: paused ? 'active' : 'paused' },
                                    paused ? '已恢复该条记忆生效' : '已暂停该条记忆',
                                  )
                                }
                              >
                                {paused ? (
                                  <>
                                    <Play size={12} aria-hidden="true" />
                                    恢复
                                  </>
                                ) : (
                                  <>
                                    <Pause size={12} aria-hidden="true" />
                                    暂停
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                className="vault-text-action vault-text-action--danger"
                                disabled={readOnlyMode || busy}
                                onClick={() => void handleDeleteMemory(mem)}
                              >
                                <Trash2 size={12} aria-hidden="true" />
                                删除
                              </button>
                            </div>
                          </>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </section>

            {/* 个人学习画像与节奏 */}
            <section className="vault-profile-section" aria-labelledby="vault-profile-heading">
              <div className="vault-section-head">
                <div className="vault-section-title-group">
                  <h2 id="vault-profile-heading" className="vault-section-heading">
                    学习画像与节奏
                  </h2>
                </div>
                {profile && (
                  <span className="vault-section-meta">
                    {profile.effective_province_name}
                    {profile.grade ? ` · ${profile.grade}` : ''}
                  </span>
                )}
              </div>

              <div className="vault-profile-card">
                <div className="vault-field-group">
                  <span className="vault-field-label">导师讲解风格</span>
                  <SegmentedControl
                    options={TEACHING_STYLE_OPTIONS}
                    value={profile?.teaching_style ?? 'balanced'}
                    onChange={(nextStyle) =>
                      void patchProfile({ teaching_style: nextStyle }, '已更新导师讲解风格')
                    }
                    size="xs"
                    tone="indigo"
                    fullWidth
                    layoutId="vault-teaching-style"
                    ariaLabel="选择导师讲解风格"
                  />
                </div>

                <div className="vault-field-group">
                  <span className="vault-field-label">每日学习预算</span>
                  <SegmentedControl
                    options={DAILY_BUDGET_OPTIONS}
                    value={dailyBudgetValue}
                    onChange={(val) =>
                      void patchProfile({ daily_minutes: Number(val) }, `已设为每日 ${val} 分钟`)
                    }
                    size="xs"
                    tone="brass"
                    fullWidth
                    layoutId="vault-daily-budget"
                    ariaLabel="选择每日学习预算"
                  />
                </div>

                <div>
                  <div className="vault-switch-row">
                    <div className="vault-switch-row__copy">
                      <span className="vault-switch-row__title">个人库自动关联</span>
                      <span className="vault-switch-row__desc">
                        提问时，允许 AI 导师检索标为「AI 可读」的个人资料并标注出处。
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={profile?.vault_context_enabled ?? true}
                      aria-label="个人库自动关联"
                      className="vault-switch"
                      disabled={readOnlyMode || savingProfile}
                      onClick={() =>
                        void patchProfile(
                          { vault_context_enabled: !(profile?.vault_context_enabled ?? true) },
                          (profile?.vault_context_enabled ?? true)
                            ? '已暂停个人库自动关联'
                            : '已开启个人库自动关联',
                        )
                      }
                    >
                      <span className="vault-switch__thumb" />
                    </button>
                  </div>

                  <div className="vault-switch-row">
                    <div className="vault-switch-row__copy">
                      <span className="vault-switch-row__title">课后提炼记忆候选</span>
                      <span className="vault-switch-row__desc">
                        复盘与错题重做后自动提炼易错点与习惯候选，经你确认后才会启用。
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={profile?.memory_suggestions_enabled ?? true}
                      aria-label="课后提炼记忆候选"
                      className="vault-switch"
                      disabled={readOnlyMode || savingProfile}
                      onClick={() =>
                        void patchProfile(
                          {
                            memory_suggestions_enabled: !(
                              profile?.memory_suggestions_enabled ?? true
                            ),
                          },
                          (profile?.memory_suggestions_enabled ?? true)
                            ? '已暂停课后记忆候选提炼'
                            : '已开启课后记忆候选提炼',
                        )
                      }
                    >
                      <span className="vault-switch__thumb" />
                    </button>
                  </div>
                </div>

                {/* Subtle preview box showing how /learn cites personal vault items */}
                <div className="vault-marginalia-preview">
                  <div className="vault-marginalia-preview__kicker">
                    <span>引用内容预览</span>
                    <span>
                      {profile?.vault_context_enabled ?? true ? '自动引用已开启' : '仅手动引用'}
                    </span>
                  </div>
                  <p className="m-0">
                    讲解到磁场边界临界条件时，导师会直接标注
                    <span className="orrery-citation-chip" aria-hidden="true">
                      个人库 1
                    </span>
                    ，点按即可核对你的原片段、笔记页码与错因提醒。
                  </p>
                </div>
              </div>
            </section>
          </aside>
        </div>
      )}

      {/* Personalized live web learning resources (Bilibili WBI + public STEM search) */}
      {!offline && (
        <section className="mt-6" aria-label="个性化实时资料发现">
          <LiveResourceDiscoverySection onSavedToVault={() => void loadVaultAll({ silent: true })} />
        </section>
      )}

      {/* Chunk Inspector SpatialDrawer */}
      <SpatialDrawer
        open={drawerOpen}
        onOpenChange={(next) => {
          setDrawerOpen(next)
          if (!next) {
            drawerReqSeqRef.current += 1
            setDrawerLoading(false)
          }
        }}
        direction="right"
        title={drawerItem ? <MathText text={drawerItem.title} /> : '查看资料片段'}
        description={
          drawerItem
            ? `${KIND_LABELS[drawerItem.kind] ?? drawerItem.kind} · 共 ${drawerItem.chunks.length} 段可检索片段`
            : undefined
        }
        className="orrery-drawer-content--wide"
      >
        {drawerLoading ? (
          <Loading />
        ) : (
          <div className="flex flex-col gap-3">
            {drawerError && <ErrorNotice error={drawerError} />}
            {drawerItem && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                  <div className="vault-row__badges">
                    <span className={`vault-chip vault-chip--${KIND_TONES[drawerItem.kind] ?? 'indigo'}`}>
                      {KIND_LABELS[drawerItem.kind] ?? drawerItem.kind}
                    </span>
                    {drawerItem.subject && (
                      <span className="vault-chip">
                        {SUBJECT_LABELS[drawerItem.subject] ?? drawerItem.subject}
                      </span>
                    )}
                    <span className="vault-section-meta">
                      {drawerItem.allow_ai ? 'AI 可检索' : '仅自留'}
                    </span>
                  </div>
                  {drawerItem.allow_ai && !savingPermissions.has(drawerItem.id) && !readOnlyMode && <Link
                    to={buildLearnCitationUrl(drawerItem.id, drawerItem.subject)}
                    className="vault-text-action"
                    onClick={() => setDrawerOpen(false)}
                  >
                    用整份资料提问
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </Link>}
                </div>

                {!drawerItem.allow_ai && <p className="vault-section-meta">
                  这份资料仅自己可见。要引用它提问，请先回到资料列表，将「仅自留」切换为「AI 可读」。
                </p>}
                {drawerItem.chunks.length === 0 ? (
                  <div className="vault-empty">
                    <FileText size={22} />
                    <strong>该条目暂无文本片段</strong>
                    <span>可能尚未完成解析或正文为空。</span>
                  </div>
                ) : (
                  <ScrollArea maxHeight="calc(100dvh - 210px)" ariaLabel="资料片段正文">
                    <div className="vault-chunk-list">
                      {drawerItem.chunks.map((chunk) => {
                        const isFocused = focusedChunkId === chunk.id
                        const locator = [
                          chunk.page_start
                            ? chunk.page_end && chunk.page_end !== chunk.page_start
                              ? `第 ${chunk.page_start}–${chunk.page_end} 页`
                              : `第 ${chunk.page_start} 页`
                            : null,
                          chunk.section_title || null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                        return (
                          <div
                            key={chunk.id}
                            className={
                              'vault-chunk-card' + (isFocused ? ' vault-chunk-card--focused' : '')
                            }
                          >
                            <div className="vault-chunk-card__head">
                              <span className="orrery-tabular">
                                <strong className="text-[var(--vermilion)]">第 {chunk.ordinal} 段</strong>
                                {locator ? ` · ${locator}` : ''}
                              </span>
                              {drawerItem.allow_ai && !savingPermissions.has(drawerItem.id) && !readOnlyMode && <Link
                                to={buildLearnCitationUrl(
                                  drawerItem.id,
                                  chunk.subject || drawerItem.subject,
                                  chunk.id,
                                )}
                                className="vault-text-action"
                                onClick={() => setDrawerOpen(false)}
                              >
                                用这段资料提问
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </Link>}
                            </div>
                            <div className="vault-chunk-card__body">
                              <MarkdownMath markdown={chunk.text} />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </ScrollArea>
                )}
              </>
            )}
          </div>
        )}
      </SpatialDrawer>

      {/* Import Private Material SpatialModal */}
      <SpatialModal
        open={addOpen}
        onOpenChange={setAddOpen}
        title="收录到个人知识库"
        description="上传讲义、试卷或摘录公式，文件仅对你本人可见。"
        size="md"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <TactileButton
              variant="ghost"
              size="sm"
              disabled={addSubmitting}
              onClick={() => setAddOpen(false)}
            >
              取消
            </TactileButton>
            <TactileButton
              variant="primary"
              size="sm"
              loading={addSubmitting}
              onClick={() => void handleSubmitAddMaterial()}
            >
              {addTab === 'upload' ? '上传并建立索引' : '存入个人知识库'}
            </TactileButton>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <FolioTabs
            items={ADD_MODAL_TABS}
            value={addTab}
            onChange={setAddTab}
            variant="underline"
            accent="indigo"
            size="sm"
            ariaLabel="导入方式"
          />

          {addTab === 'upload' ? (
            <div className="flex flex-col gap-3">
              <input
                ref={uploadFileInputRef}
                type="file"
                accept=".pdf,.docx,.pptx,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp,.bmp,.c,.h,.cpp,.py,.java,.js,.ts,.tex,.csv"
                className="sr-only"
                onChange={handleSelectUploadFile}
              />
              <div
                role="button"
                tabIndex={0}
                className={'vault-dropzone' + (uploadDragging ? ' vault-dropzone--drag' : '')}
                onClick={() => uploadFileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    uploadFileInputRef.current?.click()
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  setUploadDragging(true)
                }}
                onDragLeave={() => setUploadDragging(false)}
                onDrop={handleDropFile}
              >
                <FileUp size={24} className="text-[var(--indigo)]" aria-hidden="true" />
                <div className="text-sm font-medium text-[var(--ink)]">
                  点击选择文件，或拖拽至此处
                </div>
                <div className="text-[13px] text-[var(--muted)]">
                  支持 PDF、DOCX、Markdown、TXT 及题目/板书图片
                </div>
                {uploadFile && (
                  <span className="vault-dropzone__file">
                    <FileText size={13} />
                    <span className="truncate">{uploadFile.name}</span>
                    <span className="text-[var(--muted)] orrery-tabular">
                      ({formatBytes(uploadFile.size)})
                    </span>
                  </span>
                )}
              </div>

              <div className="vault-field-group">
                <label className="vault-field-label" htmlFor="vault-upload-title">
                  资料标题（可选）
                </label>
                <input
                  id="vault-upload-title"
                  type="text"
                  className="vault-input"
                  placeholder="留空则默认使用文件名"
                  value={uploadTitle}
                  onChange={(e) => {
                    const next = e.target.value
                    setUploadTitle(next)
                    uploadTitleManualRef.current =
                      next.trim().length > 0 && next !== lastAutoUploadTitleRef.current
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="vault-field-group">
                <label className="vault-field-label" htmlFor="vault-excerpt-title">
                  摘录标题
                </label>
                <input
                  id="vault-excerpt-title"
                  type="text"
                  className="vault-input"
                  placeholder="例如：含参导数极值点偏移常用放缩式"
                  value={excerptTitle}
                  onChange={(e) => setExcerptTitle(e.target.value)}
                />
              </div>

              <div className="vault-field-group">
                <label className="vault-field-label" htmlFor="vault-excerpt-body">
                  摘录正文与公式（支持 Markdown / LaTeX）
                </label>
                <textarea
                  id="vault-excerpt-body"
                  className="vault-textarea"
                  rows={5}
                  placeholder="例如：对数均值不等式：对任意 $a, b > 0$ 且 $a \neq b$，有 $\sqrt{ab} < \frac{a-b}{\ln a - \ln b} < \frac{a+b}{2}$。"
                  value={excerptContent}
                  onChange={(e) => setExcerptContent(e.target.value)}
                />
              </div>

              {excerptContent.trim() && /[$\\^_]/.test(excerptContent) && (
                <div className="vault-marginalia-preview">
                  <div className="vault-marginalia-preview__kicker">
                    <span>公式排版预览</span>
                  </div>
                  <div className="text-[13px] text-[var(--ink)]">
                    <MathText text={excerptContent} />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="vault-field-group">
            <span className="vault-field-label">学科归属</span>
            <SegmentedControl
              options={SUBJECT_SEGMENT_OPTIONS}
              value={addSubject}
              onChange={setAddSubject}
              size="xs"
              tone="paper"
              fullWidth
              layoutId="vault-add-subject"
              ariaLabel="选择资料学科归属"
            />
          </div>

          <div className="vault-switch-row" style={{ paddingBottom: 0 }}>
            <div className="vault-switch-row__copy">
              <span className="vault-switch-row__title">允许 AI 导师检索此资料</span>
              <span className="vault-switch-row__desc">
                开启后，提问相关考点时 AI 导师可检索并注明出处，随时可关闭。
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={addAllowAi}
              aria-label="允许 AI 导师检索此资料"
              className="vault-switch"
              onClick={() => setAddAllowAi((v) => !v)}
            >
              <span className="vault-switch__thumb" />
            </button>
          </div>
        </div>
      </SpatialModal>

      {/* Backup & Migration SpatialModal */}
      <SpatialModal
        open={backupOpen}
        onOpenChange={setBackupOpen}
        title="备份与迁移"
        description="导出或恢复你的个人资料、片段索引与 AI 记忆。"
        size="lg"
      >
        <div className="flex flex-col gap-4">
          <FolioTabs
            items={BACKUP_MODAL_TABS}
            value={backupTab}
            onChange={setBackupTab}
            variant="underline"
            accent="brass"
            size="sm"
            ariaLabel="备份或恢复"
          />

          {backupTab === 'export' ? (
            <div className="flex flex-col gap-4">
              <div className="vault-field-group">
                <span className="vault-field-label">选择导出格式</span>
                <SegmentedControl
                  options={EXPORT_FORMAT_OPTIONS}
                  value={exportFormat}
                  onChange={setExportFormat}
                  size="sm"
                  tone="indigo"
                  fullWidth
                  layoutId="vault-export-format"
                  ariaLabel="选择导出格式"
                />
              </div>

              <div className="orrery-marginalia">
                {exportFormat === 'db'
                  ? 'SQLite 单文件（.orrery.db）包含完整结构化表、FTS5 全文检索片段与学习画像，可跨设备单文件迁移或直接用任意 SQLite 工具查验。'
                  : 'JSON 快照（.orrery.json）为可读纯文本归档，便于版本控制、脚本检视与跨平台导入恢复。'}
              </div>

              <div className="flex items-center gap-3">
                <TactileButton
                  variant="primary"
                  size="sm"
                  loading={exporting}
                  iconLeft={<Download size={14} />}
                  onClick={() => void handleRunExport()}
                >
                  生成并下载备份
                </TactileButton>
              </div>

              {lastExport && (
                <div className="vault-profile-card" style={{ gap: 10 }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--emerald)]">
                      <CheckCircle2 size={15} />
                      已就绪：{lastExport.filename}
                    </span>
                    <span className="vault-section-meta">
                      {formatBytes(lastExport.size_bytes)} · {formatDateTime(lastExport.created_at)}
                    </span>
                  </div>
                  {Object.keys(lastExport.counts ?? {}).length > 0 && (
                    <div className="vault-count-strip">
                      {Object.entries(lastExport.counts).map(([key, count]) => (
                        <span key={key} className="vault-count-chip">
                          <span>{SUMMARY_ENTITY_LABELS[key] ?? key}</span>
                          <strong>{count}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                  <div>
                    <TactileButton
                      variant="outline"
                      size="xs"
                      iconLeft={<Download size={12} />}
                      onClick={() => void download(lastExport.download_url, lastExport.filename)}
                    >
                      重新下载文件
                    </TactileButton>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <input
                ref={importFileInputRef}
                type="file"
                accept=".db,.sqlite,.json,.orrery.db,.orrery.json"
                className="sr-only"
                onChange={(e) => void handleSelectImportFile(e)}
              />

              <div
                role="button"
                tabIndex={0}
                className="vault-dropzone"
                onClick={() => importFileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    importFileInputRef.current?.click()
                  }
                }}
              >
                <ArchiveRestore size={24} className="text-[var(--brass)]" aria-hidden="true" />
                <div className="text-sm font-medium text-[var(--ink)]">
                  {previewingImport ? '正在解析备份文件并检测冲突…' : '选择 .orrery.db 或 .orrery.json 备份文件'}
                </div>
                <div className="text-[13px] text-[var(--muted)]">
                  先展示精确条目数与冲突预检，由你确认后再写入恢复
                </div>
                {importFile && (
                  <span className="vault-dropzone__file">
                    <Database size={13} />
                    <span className="truncate">{importFile.name}</span>
                    <span className="text-[var(--muted)] orrery-tabular">
                      ({formatBytes(importFile.size)})
                    </span>
                  </span>
                )}
              </div>

              {importPreview && (
                <div className="vault-profile-card" style={{ gap: 12 }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--ink)]">
                      预检报告 · {importPreview.filename}
                    </span>
                    <span
                      className={`vault-chip ${
                        importPreview.valid ? 'vault-chip--emerald' : 'vault-chip--crimson'
                      }`}
                    >
                      {importPreview.valid ? '校验通过' : '格式异常'}
                    </span>
                  </div>

                  {Object.keys(importPreview.summary ?? {}).length > 0 && (
                    <div className="vault-count-strip">
                      {Object.entries(importPreview.summary).map(([key, count]) => (
                        <span key={key} className="vault-count-chip">
                          <span>{SUMMARY_ENTITY_LABELS[key] ?? key}</span>
                          <strong>{count}</strong>
                        </span>
                      ))}
                    </div>
                  )}

                  {importPreview.warnings?.length > 0 && (
                    <div className="flex flex-col gap-1 text-[13px] text-[var(--crimson)]">
                      {importPreview.warnings.map((w, idx) => (
                        <div key={idx} className="inline-flex items-start gap-1.5">
                          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {importPreview.conflicts?.length > 0 && (
                    <div>
                      <div className="vault-field-label mb-1.5">
                        冲突预检（共 {importPreview.conflicts.length} 项）
                      </div>
                      <ScrollArea maxHeight={180} ariaLabel="导入冲突明细">
                        <table className="orrery-monograph-table">
                          <thead>
                            <tr>
                              <th>类别</th>
                              <th>标题</th>
                              <th>合并策略</th>
                            </tr>
                          </thead>
                          <tbody>
                            {importPreview.conflicts.map((c, idx) => (
                              <tr key={`${c.entity}:${c.title}:${idx}`}>
                                <td>{SUMMARY_ENTITY_LABELS[c.entity] ?? c.entity}</td>
                                <td>{c.title}</td>
                                <td>{CONFLICT_RESOLUTION_LABELS[c.resolution] ?? c.resolution}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </ScrollArea>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <TactileButton
                      variant="ghost"
                      size="sm"
                      disabled={committingImport}
                      onClick={() => {
                        setImportPreview(null)
                        setImportFile(null)
                      }}
                    >
                      重新选择
                    </TactileButton>
                    <TactileButton
                      variant="primary"
                      size="sm"
                      loading={committingImport}
                      disabled={!importPreview.valid}
                      onClick={() => void handleCommitImport()}
                    >
                      确认导入并恢复
                    </TactileButton>
                  </div>
                </div>
              )}

              {importCommitResult && (
                <div className="vault-profile-card" style={{ gap: 8 }}>
                  <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--emerald)]">
                    <CheckCircle2 size={15} />
                    {importCommitResult.message || '导入恢复已完成'}
                  </div>
                  <div className="vault-count-strip">
                    {Object.entries(importCommitResult.imported ?? {}).map(([k, v]) => (
                      <span key={`imp-${k}`} className="vault-count-chip">
                        <span>已导入 {SUMMARY_ENTITY_LABELS[k] ?? k}</span>
                        <strong>{v}</strong>
                      </span>
                    ))}
                    {Object.entries(importCommitResult.skipped ?? {}).map(([k, v]) =>
                      v > 0 ? (
                        <span key={`skip-${k}`} className="vault-count-chip">
                          <span>已跳过 {SUMMARY_ENTITY_LABELS[k] ?? k}</span>
                          <strong>{v}</strong>
                        </span>
                      ) : null,
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </SpatialModal>
    </div>
  )
}
