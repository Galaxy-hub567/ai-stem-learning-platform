import { Engraving } from '../design/Engraving'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowUpRight,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  Hash,
  ListChecks,
  PanelLeft,
  PenLine,
  Plus,
  Save,
  Search,
  NotebookPen,
  Star,
  Table2,
  Trash2,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { askCopilot } from '../CopilotDrawer'
import { MarkdownMath } from '../MarkdownMath'
import {
  OriginPopover,
  SPRING_TACTILE,
  ScrollArea,
  SegmentedControl,
  SelectField,
  SpatialDrawer,
  TAP_PRESS,
  TactileButton,
  confirmAction,
  type SegmentedControlOption,
  type SelectFieldOption,
} from '../design'
import { ErrorNotice, Loading, MathText, plainMathLabel, useLoad, useWorkspace } from '../ui'
import type {
  NoteAIAssistRequest,
  NoteAIAssistResponse,
  ResourceDetailOut,
  StudyNoteCreate,
  StudyNoteOut,
  StudyNoteUpdate,
} from '../types'
import { getOverview, type CurriculumChapterOverview } from './curriculum'
import { subjects, useInitialSubject } from './Practice'
import './studio.css'

type Subject = NonNullable<StudyNoteCreate['subject']>
type SubjectFilterValue = '' | Subject
type EditorViewMode = 'write' | 'split' | 'preview'
type AIAssistAction = NonNullable<NoteAIAssistRequest['action']>

interface NoteDraftFields {
  title: string
  subject: Subject
  tags: string
  pinned: boolean
  content_md: string
}

interface DraftSession {
  key: string
  subject: Subject
}

const SUBJECT_FILTER_OPTIONS: ReadonlyArray<SegmentedControlOption<SubjectFilterValue>> = [
  { value: '', label: '全部' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

const SUBJECT_SELECT_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

const VIEW_MODE_OPTIONS: ReadonlyArray<SegmentedControlOption<EditorViewMode>> = [
  { value: 'write', label: '编辑', icon: <PenLine size={13} /> },
  { value: 'split', label: '分栏', icon: <Columns2 size={13} /> },
  { value: 'preview', label: '预览', icon: <Eye size={13} /> },
]

const FORMULA_CHIPS: ReadonlyArray<{
  label: string
  snippet: string
  select?: string
}> = [
  { label: '行内公式', snippet: '$x^2$', select: 'x^2' },
  { label: '独立公式', snippet: '\n$$\nF = ma\n$$\n', select: 'F = ma' },
  {
    label: '实验记录',
    snippet: '\n## 实验记录\n\n要验证的问题\n\n保持不变的条件：\n\n| 组别 | 改变的参数与单位 | 观察结果 |\n| --- | --- | --- |\n| 对照组 |  |  |\n| 实验组 |  |  |\n\n我的解释：\n\n下一步验证：\n',
    select: '要验证的问题',
  },
  {
    label: '错题订正',
    snippet: '\n## 错题订正\n\n题目与已知条件\n\n最先出错的一步：\n\n正确推导：\n\n下次如何检查：\n',
    select: '题目与已知条件',
  },
  {
    label: '化学可逆',
    snippet: '\n$$2\\mathrm{SO_2} + \\mathrm{O_2} \\rightleftharpoons 2\\mathrm{SO_3}$$\n',
  },
  {
    label: '对比表',
    snippet: '\n| 项目 | 方法一 | 方法二 |\n| --- | --- | --- |\n| 适用条件 |  |  |\n',
  },
  {
    label: '易错注',
    snippet: '\n> **易错注** 请核对定义域、单位制与取等条件。\n',
    select: '请核对定义域、单位制与取等条件。',
  },
]

const AI_ASSIST_ITEMS: ReadonlyArray<{
  id: AIAssistAction
  label: string
  desc: string
  icon: typeof NotebookPen
}> = [
  {
    id: 'summarize',
    label: '提炼速记',
    desc: '梳理考前 3 分钟核心结论与检查清单',
    icon: ListChecks,
  },
  {
    id: 'expand_formulas',
    label: '补全公式表',
    desc: '补齐高频公式、二级结论与典型易错点',
    icon: Table2,
  },
  {
    id: 'make_flashcards',
    label: '生成自测闪卡',
    desc: '基于正文提炼 3 组带解析的考前自测问答',
    icon: NotebookPen,
  },
]

const SUBJECT_KEYS: ReadonlyArray<Subject> = ['math', 'physics', 'chemistry']

function isValidSubject(val: string | null | undefined): val is Subject {
  return val === 'math' || val === 'physics' || val === 'chemistry'
}

function parseServerDate(iso: string): Date {
  return new Date(/(Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : iso + 'Z')
}

function getTimestamp(iso: string): number {
  const t = parseServerDate(iso).getTime()
  return Number.isNaN(t) ? 0 : t
}

function formatRelativeDate(iso: string): string {
  const date = parseServerDate(iso)
  const ts = date.getTime()
  if (Number.isNaN(ts)) return ''
  const now = new Date()
  const diffMs = now.getTime() - ts
  if (diffMs < 60_000) return '刚刚'
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分钟前`

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86_400_000
  const hhmm = date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  if (ts >= startOfToday) return `今天 ${hhmm}`
  if (ts >= startOfYesterday) return '昨天'
  const diffDays = Math.floor((startOfToday - ts) / 86_400_000) + 1
  if (diffDays < 7) return `${diffDays} 天前`

  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  if (date.getFullYear() === now.getFullYear()) return `${mm}-${dd}`
  return `${date.getFullYear()}-${mm}-${dd}`
}

function formatEditedMeta(iso: string): string {
  const date = parseServerDate(iso)
  const ts = date.getTime()
  if (Number.isNaN(ts)) return ''
  const now = new Date()
  const diffMs = now.getTime() - ts
  if (diffMs < 60_000) return '刚刚编辑'
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分钟前编辑`

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const hhmm = date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  if (ts >= startOfToday) return `今天 ${hhmm} 编辑`
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${mm}-${dd} ${hhmm} 编辑`
}

function parseTags(raw: string): string[] {
  const seen: string[] = []
  for (const part of raw.split(/[,，]/)) {
    const clean = part.trim()
    if (clean && !seen.includes(clean)) seen.push(clean)
  }
  return seen
}

function deriveNoteTitle(content: string, subject: Subject): string {
  for (const rawLine of content.split(/\r?\n/)) {
    const cleaned = rawLine
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s*/, '')
      .replace(/^\s*[-*•]\s+/, '')
      .replace(/^\s*\d+[.)、]\s*/, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .trim()
    if (cleaned) return cleaned.slice(0, 60)
  }
  return `${subjects[subject] || '学习'}随笔`
}

function serializeDraft(d: NoteDraftFields): string {
  return JSON.stringify({
    title: d.title,
    subject: d.subject,
    tags: d.tags,
    pinned: d.pinned,
    content_md: d.content_md,
  })
}

function sortByRecent(list: ReadonlyArray<StudyNoteOut>): StudyNoteOut[] {
  return [...list].sort((a, b) => {
    const diff = getTimestamp(b.updated_at) - getTimestamp(a.updated_at)
    return diff !== 0 ? diff : b.id - a.id
  })
}

const inFlightDraftKeys = new Set<string>()

function draftStorageKey(userId: string): string {
  return `zhixu.note.draft.${userId}`
}

function noteStorageKey(userId: string, noteId: number): string {
  return `zhixu.note.${userId}.${noteId}`
}

function writeLocalNewDraft(userId: string, draft: NoteDraftFields, draftKey?: string): void {
  sessionStorage.setItem(
    draftStorageKey(userId),
    JSON.stringify(draftKey ? { ...draft, _draftKey: draftKey } : draft),
  )
}

function clearLocalNewDraftIfOwned(userId: string, draftKey?: string): void {
  try {
    const key = draftStorageKey(userId)
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    if (draftKey) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed._draftKey === 'string' && parsed._draftKey !== draftKey) {
        return
      }
    }
    sessionStorage.removeItem(key)
  } catch {
    /* ignore storage errors */
  }
}

function clearLocalNoteDraftIfMatches(
  userId: string,
  noteId: number,
  expectedSerialized: string,
): void {
  try {
    const key = noteStorageKey(userId, noteId)
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (
      parsed?.draft &&
      typeof parsed.draft.title === 'string' &&
      typeof parsed.draft.content_md === 'string' &&
      typeof parsed.draft.tags === 'string' &&
      isValidSubject(parsed.draft.subject)
    ) {
      const storedSerialized = serializeDraft({
        title: parsed.draft.title,
        subject: parsed.draft.subject,
        tags: parsed.draft.tags,
        pinned: Boolean(parsed.draft.pinned),
        content_md: parsed.draft.content_md,
      })
      if (storedSerialized !== expectedSerialized) {
        return
      }
    }
    sessionStorage.removeItem(key)
  } catch {
    /* ignore storage errors */
  }
}

function readLocalNewDraft(userId: string): NoteDraftFields | null {
  try {
    const raw = sessionStorage.getItem(draftStorageKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (typeof parsed?._draftKey === 'string' && inFlightDraftKeys.has(parsed._draftKey)) {
      return null
    }
    if (
      parsed &&
      typeof parsed.title === 'string' &&
      typeof parsed.content_md === 'string' &&
      typeof parsed.tags === 'string' &&
      isValidSubject(parsed.subject)
    ) {
      return {
        title: parsed.title,
        subject: parsed.subject,
        tags: parsed.tags,
        pinned: Boolean(parsed.pinned),
        content_md: parsed.content_md,
      }
    }
  } catch {
    /* ignore storage errors */
  }
  return null
}

function readLocalNoteDraft(note: StudyNoteOut): NoteDraftFields | null {
  try {
    const raw = sessionStorage.getItem(noteStorageKey(note.user_id, note.id))
    if (!raw) return null
    const local = JSON.parse(raw)
    if (
      local?.updated_at === note.updated_at &&
      typeof local.draft?.content_md === 'string' &&
      typeof local.draft?.title === 'string' &&
      typeof local.draft?.tags === 'string'
    ) {
      return {
        title: local.draft.title,
        subject: isValidSubject(local.draft.subject) ? local.draft.subject : (note.subject as Subject),
        tags: local.draft.tags,
        pinned: Boolean(local.draft.pinned),
        content_md: local.draft.content_md,
      }
    }
  } catch {
    /* ignore storage errors */
  }
  return null
}

function countChars(text: string): number {
  return text.replace(/\s+/g, '').length
}

export default function NotesStudio() {
  const { user, navigate, notify } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const initialSubject = useInitialSubject()

  const [subjectFilter, setSubjectFilter] = useState<SubjectFilterValue>(
    isValidSubject(initialSubject) ? initialSubject : '',
  )
  const [search, setSearch] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [copyingHandbook, setCopyingHandbook] = useState(false)

  // Local draft session (NO immediate POST /api/notes on "+ 新建笔记")
  const draftCounterRef = useRef(0)
  const [draftSession, setDraftSession] = useState<DraftSession | null>(null)
  const draftSessionRef = useRef<DraftSession | null>(draftSession)
  draftSessionRef.current = draftSession
  const discardedDraftKeysRef = useRef<Set<string>>(new Set())
  const deletedNoteIdsRef = useRef<Set<number>>(new Set())
  // Maps promoted note IDs to their original draft instance key so NoteEditor never remounts mid-typing
  const stableKeysRef = useRef<Map<number, string>>(new Map())

  // Notes data + flicker-free local state mirror
  const notesQuery = useLoad(async () => (await api.get<StudyNoteOut[]>('/api/notes')).data, [])
  const [notesList, setNotesList] = useState<StudyNoteOut[]>([])
  const notesListRef = useRef<StudyNoteOut[]>([])
  notesListRef.current = notesList
  const [notesReady, setNotesReady] = useState(false)

  useEffect(() => {
    if (notesQuery.data) {
      setNotesList(notesQuery.data)
      setNotesReady(true)
    }
  }, [notesQuery.data])

  const overviewQuery = useLoad(getOverview, [])
  const chapters = overviewQuery.data?.chapters || []

  // URL params ONLY for ?note= and ?handbook= (NEVER read or write ?tab=)
  const rawNoteId = Number(params.get('note'))
  const urlNoteId = Number.isFinite(rawNoteId) && rawNoteId > 0 ? rawNoteId : 0
  const rawHandbookId = Number(params.get('handbook'))
  const urlHandbookId =
    !urlNoteId && Number.isFinite(rawHandbookId) && rawHandbookId > 0 ? rawHandbookId : 0

  // Collapsible sidebar group states (reference handbooks collapsed by default unless viewing one)
  const [pinnedOpen, setPinnedOpen] = useState(true)
  const [recentOpen, setRecentOpen] = useState(true)
  const [handbooksOpen, setHandbooksOpen] = useState(() => urlHandbookId > 0)
  const [openHandbookSubjects, setOpenHandbookSubjects] = useState<Record<Subject, boolean>>({
    math: true,
    physics: false,
    chemistry: false,
  })

  // Exit local draft mode ONLY when URL selection actually changes to a real note/handbook (e.g. Back/Forward)
  const prevUrlRef = useRef({ note: urlNoteId, handbook: urlHandbookId })
  useEffect(() => {
    const changed =
      prevUrlRef.current.note !== urlNoteId || prevUrlRef.current.handbook !== urlHandbookId
    prevUrlRef.current = { note: urlNoteId, handbook: urlHandbookId }
    if (changed && (urlNoteId > 0 || urlHandbookId > 0)) {
      setDraftSession(null)
    }
  }, [urlNoteId, urlHandbookId])

  // Auto-expand reference handbooks when viewing a handbook
  useEffect(() => {
    if (urlHandbookId > 0) {
      setHandbooksOpen(true)
    }
  }, [urlHandbookId])

  const updateUrlSelection = useCallback(
    (patch: { note?: number | null; handbook?: number | null }, replace = false) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (patch.note !== undefined) {
            if (patch.note === null) next.delete('note')
            else next.set('note', String(patch.note))
          }
          if (patch.handbook !== undefined) {
            if (patch.handbook === null) next.delete('handbook')
            else next.set('handbook', String(patch.handbook))
          }
          return next
        },
        { replace },
      )
    },
    [setParams],
  )

  const recentOrderedNotes = useMemo(() => sortByRecent(notesList), [notesList])
  const mostRecentNote = recentOrderedNotes[0] ?? null

  // Resolve active display target:
  // 1) Local new draft if user clicked "+ 新建笔记"
  // 2) Explicit ?note=<id>
  // 3) Explicit ?handbook=<id>
  // 4) Default to most recent personal note (personal notes first!)
  // 5) Serene welcome folio if 0 personal notes
  const activeMode: 'draft' | 'note' | 'handbook' | 'welcome' = draftSession
    ? 'draft'
    : urlNoteId > 0
      ? 'note'
      : urlHandbookId > 0
        ? 'handbook'
        : mostRecentNote
          ? 'note'
          : 'welcome'

  const effectiveNoteId = activeMode === 'note' ? (urlNoteId > 0 ? urlNoteId : mostRecentNote?.id ?? 0) : 0
  const activeNote = useMemo(
    () => (effectiveNoteId ? notesList.find((n) => n.id === effectiveNoteId) ?? null : null),
    [effectiveNoteId, notesList],
  )

  const activeHandbookId = activeMode === 'handbook' ? urlHandbookId : 0
  const activeChapter = useMemo(
    () => (activeHandbookId ? chapters.find((c) => c.handbook_resource_id === activeHandbookId) : undefined),
    [activeHandbookId, chapters],
  )
  const activeQuiz = activeChapter?.quizzes[0]

  useEffect(() => {
    if (activeChapter && isValidSubject(activeChapter.subject)) {
      const sub = activeChapter.subject
      setOpenHandbookSubjects((prev) => (prev[sub] ? prev : { ...prev, [sub]: true }))
    }
  }, [activeChapter])

  const handbookQuery = useLoad(
    async () =>
      activeHandbookId
        ? (await api.get<ResourceDetailOut>('/api/resources/' + activeHandbookId)).data
        : undefined,
    [activeHandbookId],
  )
  const handbookDoc = handbookQuery.data

  // Sidebar filtered personal notes split into Pinned & Recent
  const normalizedQuery = search.trim().toLowerCase()
  const filteredNotes = useMemo(() => {
    return recentOrderedNotes.filter((n) => {
      if (subjectFilter && n.subject !== subjectFilter) return false
      if (!normalizedQuery) return true
      const haystack = [n.title, n.content_md, ...n.tags].join(' ').toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [recentOrderedNotes, subjectFilter, normalizedQuery])

  const pinnedNotes = useMemo(() => filteredNotes.filter((n) => n.pinned), [filteredNotes])
  const unpinnedNotes = useMemo(() => filteredNotes.filter((n) => !n.pinned), [filteredNotes])

  const filteredChaptersBySubject = useMemo(() => {
    const visibleSubjects = subjectFilter ? [subjectFilter] : SUBJECT_KEYS
    return visibleSubjects
      .map((sub) => {
        const items = chapters.filter((c) => {
          if (c.subject !== sub) return false
          if (!normalizedQuery) return true
          return [c.title, c.book_name, ...c.key_points].join(' ').toLowerCase().includes(normalizedQuery)
        })
        return { subject: sub, label: subjects[sub] || sub, items }
      })
      .filter((group) => group.items.length > 0)
  }, [chapters, subjectFilter, normalizedQuery])

  const openNote = useCallback(
    (noteId: number) => {
      setDraftSession(null)
      setDrawerOpen(false)
      updateUrlSelection({ note: noteId, handbook: null })
      window.scrollTo({ top: 0, behavior: 'instant' })
    },
    [updateUrlSelection],
  )

  const openHandbook = useCallback(
    (handbookId: number) => {
      setDraftSession(null)
      setHandbooksOpen(true)
      setDrawerOpen(false)
      updateUrlSelection({ handbook: handbookId, note: null })
      window.scrollTo({ top: 0, behavior: 'instant' })
    },
    [updateUrlSelection],
  )

  const startNewDraft = useCallback(() => {
    const defaultSubject: Subject = isValidSubject(subjectFilter)
      ? subjectFilter
      : isValidSubject(activeNote?.subject)
        ? activeNote.subject
        : isValidSubject(activeChapter?.subject)
          ? activeChapter.subject
          : 'math'
    const nextKey = `draft-${Date.now()}-${++draftCounterRef.current}`
    setDraftSession({ key: nextKey, subject: defaultSubject })
    setDrawerOpen(false)
    if (urlNoteId > 0 || urlHandbookId > 0) {
      updateUrlSelection({ note: null, handbook: null })
    }
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [activeChapter?.subject, activeNote?.subject, subjectFilter, updateUrlSelection, urlHandbookId, urlNoteId])

  const openFirstHandbook = useCallback(() => {
    const preferredSubject = isValidSubject(subjectFilter)
      ? subjectFilter
      : isValidSubject(initialSubject)
        ? initialSubject
        : 'math'
    const candidate =
      chapters.find((c) => c.subject === preferredSubject && c.handbook_resource_id) ??
      chapters.find((c) => c.handbook_resource_id)
    setHandbooksOpen(true)
    if (candidate?.handbook_resource_id) {
      openHandbook(candidate.handbook_resource_id)
    } else {
      notify('当前没有可读讲义，可从课本与章节开始。')
      navigate('/textbooks')
    }
  }, [chapters, initialSubject, navigate, notify, openHandbook, subjectFilter])

  const handleNoteCreated = useCallback(
    (created: StudyNoteOut, originKey?: string) => {
      if (originKey && discardedDraftKeysRef.current.has(originKey)) {
        deletedNoteIdsRef.current.add(created.id)
        void api.delete('/api/notes/' + created.id).catch(() => {})
        return
      }
      if (deletedNoteIdsRef.current.has(created.id)) {
        return
      }
      setNotesList((prev) => [created, ...prev.filter((n) => n.id !== created.id)])
      setNotesReady(true)

      const isOriginStillActive = !originKey || draftSessionRef.current?.key === originKey
      if (!isOriginStillActive) {
        return
      }
      if (originKey) {
        stableKeysRef.current.set(created.id, originKey)
      }
      setDraftSession(null)
      updateUrlSelection({ note: created.id, handbook: null }, true)
    },
    [updateUrlSelection],
  )

  const handleNoteUpdated = useCallback((updated: StudyNoteOut) => {
    if (deletedNoteIdsRef.current.has(updated.id)) return
    setNotesList((prev) => {
      const exists = prev.some((n) => n.id === updated.id)
      if (!exists) return [updated, ...prev]
      return prev.map((n) => (n.id === updated.id ? updated : n))
    })
  }, [])

  const handleNoteDeleted = useCallback(
    (deletedId: number, opts?: { silent?: boolean }) => {
      deletedNoteIdsRef.current.add(deletedId)
      const remaining = notesListRef.current.filter((n) => n.id !== deletedId)
      notesListRef.current = remaining
      setNotesList(remaining)
      stableKeysRef.current.delete(deletedId)
      if (!draftSessionRef.current) {
        const nextNote = sortByRecent(remaining)[0]
        if (nextNote) {
          updateUrlSelection({ note: nextNote.id, handbook: null }, true)
        } else {
          updateUrlSelection({ note: null, handbook: null }, true)
        }
      }
      if (!opts?.silent) {
        notify('笔记已删除')
      }
    },
    [notify, updateUrlSelection],
  )

  const handleDiscardDraft = useCallback(
    (originKey?: string) => {
      if (originKey) {
        discardedDraftKeysRef.current.add(originKey)
      }
      clearLocalNewDraftIfOwned(user.id, originKey)
      if (originKey && draftSessionRef.current?.key !== originKey) {
        return
      }
      setDraftSession(null)
      const latestNote = sortByRecent(notesListRef.current)[0] ?? null
      if (latestNote) {
        updateUrlSelection({ note: latestNote.id, handbook: null }, true)
      } else {
        updateUrlSelection({ note: null, handbook: null }, true)
      }
    },
    [updateUrlSelection, user.id],
  )

  const cloneHandbookToNote = useCallback(async () => {
    if (!handbookDoc || copyingHandbook) return
    setCopyingHandbook(true)
    try {
      const body: StudyNoteCreate = {
        title: handbookDoc.title,
        content_md: handbookDoc.extracted_text || handbookDoc.text_preview || '',
        chapter_id: handbookDoc.chapter_id ?? null,
        subject: isValidSubject(handbookDoc.subject) ? handbookDoc.subject : 'math',
        tags: handbookDoc.knowledge_tags || [],
      }
      const { data } = await api.post<StudyNoteOut>('/api/notes', body)
      setNotesList((prev) => [data, ...prev.filter((n) => n.id !== data.id)])
      setNotesReady(true)
      setSearch('')
      setSubjectFilter('')
      openNote(data.id)
      notify('讲义已复刻为我的笔记')
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setCopyingHandbook(false)
    }
  }, [copyingHandbook, handbookDoc, notify, openNote])

  const sidebarContent = (
    <div className="notes-sidebar-inner">
      <div className="notes-sidebar-head">
        <TactileButton
          variant="primary"
          size="sm"
          className="notes-new-btn"
          iconLeft={<Plus size={15} strokeWidth={2.1} />}
          onClick={startNewDraft}
        >
          新建笔记
        </TactileButton>

        <div className="notes-search-wrap">
          <Search size={14} className="notes-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="notes-search-input"
            aria-label="筛选笔记与讲义"
            placeholder="检索标题、正文或标签…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="notes-search-clear"
              aria-label="清空搜索"
              onClick={() => setSearch('')}
            >
              <X size={13} />
            </button>
          )}
        </div>

        <SegmentedControl<SubjectFilterValue>
          options={SUBJECT_FILTER_OPTIONS}
          value={subjectFilter}
          onChange={setSubjectFilter}
          size="xs"
          tone="indigo"
          fullWidth
          ariaLabel="按学科筛选"
          className="notes-subject-seg"
        />
      </div>

      <ScrollArea className="notes-sidebar-scroll" viewportClassName="notes-sidebar-scroll-vp" fadeMasks>
        <div className="notes-sidebar-groups">
          {notesQuery.error && <ErrorNotice error={notesQuery.error} retry={notesQuery.reload} />}

          {/* Group 1: Pinned personal notes */}
          {pinnedNotes.length > 0 && (
            <section className="notes-group" aria-label="置顶笔记">
              <button
                type="button"
                className="notes-group-toggle"
                aria-expanded={pinnedOpen}
                onClick={() => setPinnedOpen((v) => !v)}
              >
                {pinnedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <Star size={12} fill="currentColor" className="notes-pin-glyph" aria-hidden="true" />
                <span className="notes-group-label">置顶</span>
                <span className="notes-group-count">{pinnedNotes.length}</span>
              </button>

              {pinnedOpen && (
                <div className="notes-group-list">
                  {pinnedNotes.map((item) => (
                    <SidebarNoteRow
                      key={item.id}
                      note={item}
                      active={activeMode === 'note' && item.id === effectiveNoteId}
                      pinned
                      onSelect={() => openNote(item.id)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Group 2: Recent personal notes */}
          <section className="notes-group" aria-label="最近笔记">
            <button
              type="button"
              className="notes-group-toggle"
              aria-expanded={recentOpen}
              onClick={() => setRecentOpen((v) => !v)}
            >
              {recentOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span className="notes-group-label">最近笔记</span>
              <span className="notes-group-count">
                {unpinnedNotes.length + (draftSession ? 1 : 0)}
              </span>
            </button>

            {recentOpen && (
              <div className="notes-group-list">
                {draftSession && (
                  <button
                    type="button"
                    className="notes-row notes-row--draft"
                    aria-current="page"
                    onClick={() => setDrawerOpen(false)}
                  >
                    <span className="notes-row-title-line">
                      <span className="notes-draft-dot" aria-hidden="true" />
                      <span className="notes-row-title">正在撰写新草稿</span>
                    </span>
                    <span className="notes-row-meta">
                      <span className={`notes-subj-tag notes-subj-tag--${draftSession.subject}`}>
                        {subjects[draftSession.subject]}
                      </span>
                      <span>本地草稿</span>
                    </span>
                  </button>
                )}

                {unpinnedNotes.map((item) => (
                  <SidebarNoteRow
                    key={item.id}
                    note={item}
                    active={activeMode === 'note' && item.id === effectiveNoteId}
                    onSelect={() => openNote(item.id)}
                  />
                ))}

                {!draftSession && filteredNotes.length === 0 && !notesQuery.loading && (
                  <div className="notes-sidebar-empty">
                    {notesList.length > 0 ? (
                      <>
                        <span>没有匹配的笔记</span>
                        <button
                          type="button"
                          className="notes-inline-link"
                          onClick={() => {
                            setSearch('')
                            setSubjectFilter('')
                          }}
                        >
                          清除筛选
                        </button>
                      </>
                    ) : (
                      <span>点击上方「新建笔记」，或从下方精读讲义复刻。</span>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Group 3: Reference Handbooks (collapsed by default unless viewing a handbook) */}
          <section className="notes-group notes-group--ref" aria-label="参考精读讲义">
            <button
              type="button"
              className="notes-group-toggle"
              aria-expanded={handbooksOpen}
              onClick={() => setHandbooksOpen((v) => !v)}
            >
              {handbooksOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <BookOpenText size={13} className="notes-ref-glyph" aria-hidden="true" />
              <span className="notes-group-label">参考 · 精读讲义</span>
              {chapters.length > 0 && <span className="notes-group-count">{chapters.length}</span>}
            </button>

            {handbooksOpen && (
              <div className="notes-handbook-tree">
                {overviewQuery.error && (
                  <ErrorNotice error={overviewQuery.error} retry={overviewQuery.reload} />
                )}
                {overviewQuery.loading && chapters.length === 0 && (
                  <p className="notes-sidebar-empty">正在载入讲义目录…</p>
                )}
                {filteredChaptersBySubject.map(({ subject: sub, label, items }) => {
                  const subExpanded = Boolean(subjectFilter) || Boolean(normalizedQuery) || openHandbookSubjects[sub]
                  return (
                    <div key={sub} className="notes-handbook-sub">
                      <button
                        type="button"
                        className="notes-handbook-sub-toggle"
                        aria-expanded={subExpanded}
                        onClick={() =>
                          setOpenHandbookSubjects((prev) => ({ ...prev, [sub]: !prev[sub] }))
                        }
                      >
                        {subExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span className={`notes-subj-dot notes-subj-dot--${sub}`} aria-hidden="true" />
                        <span>高中{label}</span>
                        <span className="notes-group-count">{items.length}</span>
                      </button>

                      {subExpanded && (
                        <div className="notes-handbook-items">
                          {items.map((ch) => {
                            const selected =
                              activeMode === 'handbook' && ch.handbook_resource_id === activeHandbookId
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                className="notes-chapter-row"
                                aria-current={selected ? 'page' : undefined}
                                disabled={!ch.handbook_resource_id}
                                onClick={() =>
                                  ch.handbook_resource_id && openHandbook(ch.handbook_resource_id)
                                }
                              >
                                <span className="notes-chapter-no">
                                  {String(ch.chapter_no).padStart(2, '0')}
                                </span>
                                <span className="notes-chapter-title">
                                  <MathText text={ch.title} />
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>

      <footer className="notes-sidebar-foot">
        <Link to="/knowledge" className="notes-sidebar-footer-link">
          <span>浏览公开文库与题库</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </footer>
    </div>
  )

  const editorInstanceKey =
    activeMode === 'draft' && draftSession
      ? draftSession.key
      : activeNote
        ? (stableKeysRef.current.get(activeNote.id) ?? `note-${activeNote.id}`)
        : 'empty'

  return (
    <div className="notes-desk">
      {/* Desktop persistent 256px sidebar */}
      <aside className="notes-sidebar" aria-label="笔记与精读讲义目录">
        {sidebarContent}
      </aside>

      {/* Mobile collapsible left drawer */}
      <SpatialDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        direction="left"
        title="我的笔记与讲义"
        className="notes-mobile-drawer"
        bodyClassName="notes-mobile-drawer-body"
      >
        {sidebarContent}
      </SpatialDrawer>

      {/* Main reading & writing pane */}
      <section className="notes-main" aria-label="笔记工作台">
        {activeMode === 'draft' && draftSession ? (
          <NoteEditor
            key={editorInstanceKey}
            userId={user.id}
            note={null}
            draftKey={draftSession.key}
            defaultSubject={draftSession.subject}
            onOpenDrawer={() => setDrawerOpen(true)}
            onCreated={(created) => handleNoteCreated(created, draftSession.key)}
            onUpdated={handleNoteUpdated}
            onDeleted={handleNoteDeleted}
            onDiscardDraft={() => handleDiscardDraft(draftSession.key)}
          />
        ) : activeMode === 'note' ? (
          activeNote ? (
            <NoteEditor
              key={editorInstanceKey}
              userId={user.id}
              note={activeNote}
              defaultSubject={isValidSubject(activeNote.subject) ? activeNote.subject : 'math'}
              onOpenDrawer={() => setDrawerOpen(true)}
              onCreated={(created) => handleNoteCreated(created)}
              onUpdated={handleNoteUpdated}
              onDeleted={handleNoteDeleted}
              onDiscardDraft={() => handleDiscardDraft()}
            />
          ) : notesQuery.loading && !notesReady ? (
            <div className="notes-state-pane">
              <MobileToolbarStub onOpenDrawer={() => setDrawerOpen(true)} />
              <Loading />
            </div>
          ) : (
            <div className="notes-state-pane">
              <MobileToolbarStub onOpenDrawer={() => setDrawerOpen(true)} />
              <div className="notes-folio-wrap">
                <ErrorNotice
                  error={notesQuery.error || '这篇笔记不存在或已被删除。'}
                  retry={notesQuery.reload}
                />
                <div className="notes-state-actions">
                  <TactileButton variant="primary" size="sm" iconLeft={<Plus size={14} />} onClick={startNewDraft}>
                    新建笔记
                  </TactileButton>
                  {mostRecentNote && (
                    <TactileButton
                      variant="outline"
                      size="sm"
                      onClick={() => openNote(mostRecentNote.id)}
                    >
                      打开最近笔记
                    </TactileButton>
                  )}
                </div>
              </div>
            </div>
          )
        ) : activeMode === 'handbook' ? (
          <HandbookReader
            doc={handbookDoc}
            chapter={activeChapter}
            quiz={activeQuiz}
            loading={handbookQuery.loading || (overviewQuery.loading && !handbookDoc)}
            error={handbookQuery.error || overviewQuery.error}
            copying={copyingHandbook}
            onRetry={activeHandbookId ? handbookQuery.reload : overviewQuery.reload}
            onOpenDrawer={() => setDrawerOpen(true)}
            onClone={cloneHandbookToNote}
            onAskAtDesk={() => {
              if (!handbookDoc) return
              const rawTitle = activeChapter?.title || handbookDoc.title
              const cleanTitle = plainMathLabel(rawTitle) || rawTitle
              const sub = isValidSubject(handbookDoc.subject) ? handbookDoc.subject : 'math'
              navigate(
                `/learn?q=${encodeURIComponent(`请带我系统梳理并推演：${cleanTitle}`)}&subject=${encodeURIComponent(sub)}`,
              )
            }}
            onTakeQuiz={() => {
              if (activeQuiz) navigate('/exams/take/' + activeQuiz.id)
            }}
          />
        ) : notesQuery.loading && !notesReady ? (
          <div className="notes-state-pane">
            <MobileToolbarStub onOpenDrawer={() => setDrawerOpen(true)} />
            <Loading />
          </div>
        ) : (
          <WelcomeFolio
            chapterCount={chapters.filter(chapter => chapter.handbook_resource_id).length}
            loading={overviewQuery.loading}
            onOpenDrawer={() => setDrawerOpen(true)}
            onStartWriting={startNewDraft}
            onBrowseHandbooks={openFirstHandbook}
          />
        )}
      </section>
    </div>
  )
}

function SidebarNoteRow({
  note,
  active,
  pinned = false,
  onSelect,
}: {
  note: StudyNoteOut
  active: boolean
  pinned?: boolean
  onSelect: () => void
}) {
  const sub: Subject = isValidSubject(note.subject) ? note.subject : 'math'
  return (
    <motion.button
      type="button"
      className="notes-row"
      aria-current={active ? 'page' : undefined}
      whileTap={TAP_PRESS}
      transition={SPRING_TACTILE}
      onClick={onSelect}
    >
      <span className="notes-row-title-line">
        {pinned ? (
          <Star size={12} fill="currentColor" className="notes-row-pin" aria-hidden="true" />
        ) : (
          <FileText size={12} className="notes-row-doc-icon" aria-hidden="true" />
        )}
        <span className="notes-row-title">
          <MathText text={note.title || '无标题笔记'} />
        </span>
      </span>
      <span className="notes-row-meta">
        <span className={`notes-subj-tag notes-subj-tag--${sub}`}>{subjects[sub]}</span>
        <span className="notes-row-time">{formatRelativeDate(note.updated_at)}</span>
      </span>
    </motion.button>
  )
}

function MobileToolbarStub({ onOpenDrawer }: { onOpenDrawer: () => void }) {
  return (
    <header className="notes-toolbar notes-toolbar--mobile-only">
      <TactileButton
        variant="ghost"
        size="xs"
        className="notes-drawer-btn"
        iconLeft={<PanelLeft size={15} />}
        onClick={onOpenDrawer}
      >
        目录
      </TactileButton>
    </header>
  )
}

function WelcomeFolio({
  chapterCount,
  loading,
  onOpenDrawer,
  onStartWriting,
  onBrowseHandbooks,
}: {
  chapterCount: number
  loading: boolean
  onOpenDrawer: () => void
  onStartWriting: () => void
  onBrowseHandbooks: () => void
}) {
  return (
    <div className="notes-state-pane">
      <MobileToolbarStub onOpenDrawer={onOpenDrawer} />
      <div className="notes-welcome">
        <div className="study-print"><Engraving instrument="quill" /></div>
        <h2 className="notes-welcome-title">写下你的第一篇笔记</h2>
        <p className="notes-welcome-desc">
          写下推导，或用「实验记录」「错题订正」模板整理思路。
          {chapterCount > 0 && `也可以从 ${chapterCount} 章讲义中挑一章开始读。`}
        </p>
        <div className="notes-welcome-actions">
          <TactileButton
            variant="primary"
            size="md"
            iconLeft={<PenLine size={15} />}
            onClick={onStartWriting}
          >
            新建笔记
          </TactileButton>
          <TactileButton
            variant="outline"
            size="md"
            iconLeft={<BookOpenText size={15} />}
            onClick={onBrowseHandbooks}
            disabled={loading}
          >
            {loading ? '正在读取目录…' : chapterCount ? '翻阅精读讲义' : '查看课本与章节'}
          </TactileButton>
        </div>
      </div>
    </div>
  )
}

function HandbookReader({
  doc,
  chapter,
  quiz,
  loading,
  error,
  copying,
  onRetry,
  onOpenDrawer,
  onClone,
  onAskAtDesk,
  onTakeQuiz,
}: {
  doc?: ResourceDetailOut
  chapter?: CurriculumChapterOverview
  quiz?: { id: number; title: string; province_code: string }
  loading: boolean
  error: string
  copying: boolean
  onRetry: () => void
  onOpenDrawer: () => void
  onClone: () => void
  onAskAtDesk: () => void
  onTakeQuiz: () => void
}) {
  const sub: Subject = isValidSubject(doc?.subject) ? doc.subject : 'math'
  const rawMarkdown = doc ? doc.extracted_text || doc.text_preview || '' : ''
  const hasLeadingH1 = /^\s*#\s+/.test(rawMarkdown)

  return (
    <div className="notes-reader-shell">
      <header className="notes-toolbar">
        <div className="notes-toolbar-left">
          <TactileButton
            variant="ghost"
            size="xs"
            className="notes-drawer-btn"
            iconLeft={<PanelLeft size={15} />}
            onClick={onOpenDrawer}
          >
            目录
          </TactileButton>
          {doc && (
            <span className={`notes-monograph-pill notes-monograph-pill--${sub}`}>
              {subjects[sub]}
              {chapter?.book_name ? ` · ${chapter.book_name}` : ' · 精读讲义'}
            </span>
          )}
        </div>

        {doc && (
          <div className="notes-toolbar-right">
            <TactileButton
              variant="outline"
              size="xs"
              loading={copying}
              disabled={!doc.extracted_text && !doc.text_preview}
              iconLeft={<Copy size={13} />}
              onClick={onClone}
            >
              复刻为我的笔记
            </TactileButton>
            <TactileButton
              variant="ghost"
              size="xs"
              className="notes-indigo-btn"
              iconLeft={<NotebookPen size={13} />}
              onClick={onAskAtDesk}
            >
              去提问追问本章
            </TactileButton>
            <TactileButton
              variant="subtle"
              size="xs"
              disabled={!quiz}
              iconLeft={<PenLine size={13} />}
              onClick={onTakeQuiz}
            >
              章节测验
            </TactileButton>
          </div>
        )}
      </header>

      {doc ? (
        <article className="notes-folio-wrap notes-monograph">
          <div className="notes-monograph-colophon">
            <div className="notes-monograph-eyebrow">
              {chapter && (
                <span className="orrery-section-num">
                  第 {chapter.chapter_no} 章
                </span>
              )}
              {chapter?.grade_hint && <span>{chapter.grade_hint}</span>}
              {chapter?.gaokao_weight && (
                <>
                  <span className="notes-meta-sep" aria-hidden="true">·</span>
                  <span>考频 {chapter.gaokao_weight}</span>
                </>
              )}
              {doc.source_origin && (
                <>
                  <span className="notes-meta-sep" aria-hidden="true">·</span>
                  <span>{doc.source_origin}</span>
                </>
              )}
              <button
                type="button"
                className="notes-copilot-link"
                onClick={() =>
                  askCopilot(
                    `请结合讲义《${doc.title}》提炼考点并给出例题。\n` +
                      (doc.extracted_text || doc.text_preview || '').slice(0, 2000),
                    sub,
                  )
                }
              >
                <NotebookPen size={13} aria-hidden="true" />
                <span>问 AI 导师</span>
              </button>
            </div>

            {chapter && chapter.key_points.length > 0 && (
              <div className="notes-monograph-tags" aria-label="核心考点">
                {chapter.key_points.slice(0, 6).map((kp) => (
                  <span key={kp} className="notes-marginal-tag">
                    <MathText text={kp} />
                  </span>
                ))}
              </div>
            )}
          </div>

          {!hasLeadingH1 && (
            <h1 className="notes-monograph-h1">
              <MathText text={doc.title} />
            </h1>
          )}

          <MarkdownMath className="folio-prose" markdown={rawMarkdown} />
        </article>
      ) : loading ? (
        <Loading />
      ) : (
        <div className="notes-folio-wrap">
          <ErrorNotice error={error || '未找到该章节讲义'} retry={onRetry} />
        </div>
      )}
    </div>
  )
}

function NoteEditor({
  userId,
  note,
  draftKey,
  defaultSubject,
  onOpenDrawer,
  onCreated,
  onUpdated,
  onDeleted,
  onDiscardDraft,
}: {
  userId: string
  note: StudyNoteOut | null
  draftKey?: string
  defaultSubject: Subject
  onOpenDrawer: () => void
  onCreated: (created: StudyNoteOut) => void
  onUpdated: (updated: StudyNoteOut) => void
  onDeleted: (deletedId: number, opts?: { silent?: boolean }) => void
  onDiscardDraft: () => void
}) {
  const { notify } = useWorkspace()
  const rootRef = useRef<HTMLDivElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null)

  const [initialData] = useState<{
    draft: NoteDraftFields
    saved: string
    recovered: boolean
    view: EditorViewMode
  }>(() => {
    if (note) {
      const serverFields: NoteDraftFields = {
        title: note.title,
        subject: isValidSubject(note.subject) ? note.subject : 'math',
        tags: note.tags.join('，'),
        pinned: note.pinned,
        content_md: note.content_md,
      }
      const recoveredDraft = readLocalNoteDraft(note)
      const draft = recoveredDraft ?? serverFields
      return {
        draft,
        saved: serializeDraft(serverFields),
        recovered: Boolean(recoveredDraft),
        view: draft.content_md.trim() ? 'preview' : 'write',
      }
    }
    const recoveredNew = readLocalNewDraft(userId)
    const blank: NoteDraftFields = recoveredNew ?? {
      title: '',
      subject: defaultSubject,
      tags: '',
      pinned: false,
      content_md: '',
    }
    return {
      draft: blank,
      saved: '',
      recovered: Boolean(recoveredNew && (recoveredNew.title.trim() || recoveredNew.content_md.trim())),
      view: 'write',
    }
  })

  const [draft, setDraft] = useState<NoteDraftFields>(initialData.draft)
  const [savedSnapshot, setSavedSnapshot] = useState<string>(initialData.saved)
  const [updatedAt, setUpdatedAt] = useState<string | null>(note?.updated_at ?? null)
  const [viewMode, setViewMode] = useState<EditorViewMode>(initialData.view)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    note ? 'saved' : 'idle',
  )
  const [busyAction, setBusyAction] = useState<'' | 'ai' | 'delete'>('')
  const [aiPopoverOpen, setAiPopoverOpen] = useState(false)
  const [error, setError] = useState('')
  const [recoveredNotice, setRecoveredNotice] = useState(initialData.recovered)

  // Stable refs for race-free auto-save and unmount flush
  const persistedNoteRef = useRef<StudyNoteOut | null>(note)
  if (note) persistedNoteRef.current = note

  const latestDraftRef = useRef(draft)
  latestDraftRef.current = draft

  const savedSnapshotRef = useRef(savedSnapshot)
  savedSnapshotRef.current = savedSnapshot

  const originDraftKeyRef = useRef<string | undefined>(draftKey)
  const saveInFlightRef = useRef(false)
  const queuedSaveReasonRef = useRef<'auto' | 'manual' | 'pin' | null>(null)
  const flushOnSettleRef = useRef(false)
  const confirmingDeleteRef = useRef(false)
  const deletedRef = useRef(false)
  const mountedRef = useRef(true)

  const callbacksRef = useRef({ onCreated, onUpdated, onDeleted, onDiscardDraft, notify })
  callbacksRef.current = { onCreated, onUpdated, onDeleted, onDiscardDraft, notify }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Auto-focus title on fresh empty local draft
  useEffect(() => {
    if (!note && !initialData.draft.title && !initialData.draft.content_md) {
      requestAnimationFrame(() => titleInputRef.current?.focus())
    }
  }, [initialData.draft.content_md, initialData.draft.title, note])

  const serializedDraft = serializeDraft(draft)
  const isPersisted = persistedNoteRef.current !== null
  const hasRealContent = Boolean(draft.title.trim() || draft.content_md.trim())
  const isDirty = isPersisted
    ? serializedDraft !== savedSnapshot
    : Boolean(draft.title.trim() || draft.content_md.trim() || draft.tags.trim())
  const readyForAutoCreate = draft.title.trim().length >= 2 || draft.content_md.trim().length >= 4

  // Persist unsaved edits into sessionStorage for crash/refresh recovery
  useEffect(() => {
    if (deletedRef.current) return
    const activePersisted = persistedNoteRef.current
    try {
      if (activePersisted) {
        const key = noteStorageKey(activePersisted.user_id, activePersisted.id)
        if (isDirty) {
          sessionStorage.setItem(
            key,
            JSON.stringify({ draft, updated_at: updatedAt ?? activePersisted.updated_at }),
          )
        } else {
          sessionStorage.removeItem(key)
        }
      } else {
        if (hasRealContent) {
          writeLocalNewDraft(userId, draft, originDraftKeyRef.current)
        } else {
          clearLocalNewDraftIfOwned(userId, originDraftKeyRef.current)
        }
      }
    } catch {
      if (isDirty) setError('本地草稿缓存空间不足，请手动保存或导出。')
    }
  }, [draft, hasRealContent, isDirty, updatedAt, userId])

  const saveNote = useCallback(
    async (reason: 'auto' | 'manual' | 'pin') => {
      if (deletedRef.current) return
      if (reason === 'auto' && confirmingDeleteRef.current) return
      if (saveInFlightRef.current) {
        // Queue latest edits so they flush right after the in-flight save settles
        if (
          reason === 'manual' ||
          queuedSaveReasonRef.current === null ||
          (reason === 'pin' && queuedSaveReasonRef.current === 'auto')
        ) {
          queuedSaveReasonRef.current = reason
        }
        return
      }

      const payloadDraft = { ...latestDraftRef.current }
      const payloadSerialized = serializeDraft(payloadDraft)
      const currentPersisted = persistedNoteRef.current

      if (currentPersisted && payloadSerialized === savedSnapshotRef.current) {
        if (mountedRef.current) setSaveState('saved')
        return
      }

      if (
        reason === 'auto' &&
        currentPersisted &&
        !payloadDraft.title.trim() &&
        document.activeElement === titleInputRef.current
      ) {
        return
      }

      if (!currentPersisted && !payloadDraft.title.trim() && !payloadDraft.content_md.trim()) {
        if (reason === 'manual' && mountedRef.current) {
          setError('请先输入标题或正文内容后再保存。')
        }
        return
      }

      const originKey = originDraftKeyRef.current
      saveInFlightRef.current = true
      if (!currentPersisted && originKey) {
        inFlightDraftKeys.add(originKey)
      }
      if (mountedRef.current) {
        setSaveState('saving')
        setError('')
      }

      let succeeded = false
      try {
        const resolvedTitle =
          payloadDraft.title.trim() || deriveNoteTitle(payloadDraft.content_md, payloadDraft.subject)
        const tagList = parseTags(payloadDraft.tags)

        if (!currentPersisted) {
          const createBody: StudyNoteCreate = {
            title: resolvedTitle,
            subject: payloadDraft.subject,
            content_md: payloadDraft.content_md,
            tags: tagList,
            pinned: payloadDraft.pinned,
          }
          const { data } = await api.post<StudyNoteOut>('/api/notes', createBody)
          if (originKey) {
            inFlightDraftKeys.delete(originKey)
          }

          // Reconcile if user discarded this draft while the auto-create POST was in-flight
          if (deletedRef.current) {
            clearLocalNewDraftIfOwned(userId, originKey)
            void api.delete('/api/notes/' + data.id).catch(() => {})
            return
          }

          // Preserve derived title in latestDraftRef for any follow-up queued flush
          const hasNewerCreateEdits = serializeDraft(latestDraftRef.current) !== payloadSerialized
          if (hasNewerCreateEdits && !latestDraftRef.current.title.trim()) {
            latestDraftRef.current = { ...latestDraftRef.current, title: data.title }
          }

          // Transfer newer edits into the persisted note's recovery key BEFORE clearing the new draft.
          // Only delete the original draft if the recovery-key transfer actually succeeds!
          let transferredRecovery = true
          if (hasNewerCreateEdits) {
            try {
              sessionStorage.setItem(
                noteStorageKey(data.user_id, data.id),
                JSON.stringify({ updated_at: data.updated_at, draft: latestDraftRef.current }),
              )
            } catch {
              transferredRecovery = false
            }
          }
          if (transferredRecovery) {
            clearLocalNewDraftIfOwned(userId, originKey)
          } else {
            callbacksRef.current.notify(
              '浏览器本地暂存空间不足，正在继续尝试将最新编辑同步到云端，请暂勿关闭页面',
              'error',
            )
          }

          persistedNoteRef.current = data
          const serverSnap: NoteDraftFields = {
            title: data.title,
            subject: isValidSubject(data.subject) ? data.subject : payloadDraft.subject,
            tags: data.tags.join('，'),
            pinned: data.pinned,
            content_md: data.content_md,
          }
          const nextSaved = serializeDraft(serverSnap)
          savedSnapshotRef.current = nextSaved
          succeeded = true

          if (!hasNewerCreateEdits) {
            latestDraftRef.current = serverSnap
          }

          if (mountedRef.current) {
            setSavedSnapshot(nextSaved)
            setUpdatedAt(data.updated_at)
            setRecoveredNotice(false)
            // Keep user's in-flight edits intact; only fill auto-derived title if title is still blank
            setDraft((cur) => {
              if (serializeDraft(cur) === payloadSerialized) return serverSnap
              if (!cur.title.trim()) return { ...cur, title: data.title }
              return cur
            })
            setSaveState('saved')
          }
          callbacksRef.current.onCreated(data)
          if (reason === 'manual' && mountedRef.current) {
            callbacksRef.current.notify('已保存新笔记')
          }
        } else {
          const updateBody: StudyNoteUpdate = {
            title: resolvedTitle,
            subject: payloadDraft.subject,
            chapter_id:
              payloadDraft.subject === currentPersisted.subject ? currentPersisted.chapter_id : null,
            content_md: payloadDraft.content_md,
            tags: tagList,
            pinned: payloadDraft.pinned,
          }
          const { data } = await api.put<StudyNoteOut>('/api/notes/' + currentPersisted.id, updateBody)

          if (deletedRef.current) {
            return
          }

          persistedNoteRef.current = data
          const serverSnap: NoteDraftFields = {
            title: data.title,
            subject: isValidSubject(data.subject) ? data.subject : payloadDraft.subject,
            tags: data.tags.join('，'),
            pinned: data.pinned,
            content_md: data.content_md,
          }
          const nextSaved = serializeDraft(serverSnap)
          savedSnapshotRef.current = nextSaved
          succeeded = true

          const noNewerEdits = serializeDraft(latestDraftRef.current) === payloadSerialized
          if (noNewerEdits) {
            latestDraftRef.current = serverSnap
            clearLocalNoteDraftIfMatches(data.user_id, data.id, payloadSerialized)
          }

          if (mountedRef.current) {
            setSavedSnapshot(nextSaved)
            setUpdatedAt(data.updated_at)
            setRecoveredNotice(false)
            if (noNewerEdits) {
              setDraft(serverSnap)
            }
            setSaveState('saved')
          }
          callbacksRef.current.onUpdated(data)
          if (reason === 'manual' && mountedRef.current) {
            callbacksRef.current.notify('笔记已保存')
          }
        }
      } catch (e) {
        if (!currentPersisted && originKey) {
          inFlightDraftKeys.delete(originKey)
        }
        if (mountedRef.current) {
          setSaveState('error')
          setError(errorMessage(e))
        } else if (!deletedRef.current) {
          const target = persistedNoteRef.current
          const expectedSerialized = serializeDraft(latestDraftRef.current)
          let hasRecoveryBackup = false
          try {
            if (target) {
              const recovered = readLocalNoteDraft(target)
              if (recovered && serializeDraft(recovered) === expectedSerialized) {
                hasRecoveryBackup = true
              }
            }
            if (!hasRecoveryBackup && originKey) {
              const rawNew = sessionStorage.getItem(draftStorageKey(userId))
              if (rawNew) {
                const parsed = JSON.parse(rawNew)
                if (
                  parsed &&
                  parsed._draftKey === originKey &&
                  typeof parsed.title === 'string' &&
                  typeof parsed.content_md === 'string' &&
                  typeof parsed.tags === 'string' &&
                  isValidSubject(parsed.subject)
                ) {
                  const candidate: NoteDraftFields = {
                    title: parsed.title,
                    subject: parsed.subject,
                    tags: parsed.tags,
                    pinned: Boolean(parsed.pinned),
                    content_md: parsed.content_md,
                  }
                  if (serializeDraft(candidate) === expectedSerialized) {
                    hasRecoveryBackup = true
                  }
                }
              }
            }
          } catch {
            hasRecoveryBackup = false
          }
          callbacksRef.current.notify(
            hasRecoveryBackup
              ? `刚离开的笔记未能同步至云端（${errorMessage(e)}），未保存修改已暂存在本地，重新打开即可恢复`
              : `刚离开的笔记未能同步至云端且本地暂存不可用（${errorMessage(e)}），请重新核对笔记内容`,
            'error',
          )
        }
      } finally {
        saveInFlightRef.current = false
        const pendingReason = queuedSaveReasonRef.current
        const shouldFlushOnUnmount = flushOnSettleRef.current
        queuedSaveReasonRef.current = null
        flushOnSettleRef.current = false

        if (succeeded && !deletedRef.current) {
          const currentSerialized = serializeDraft(latestDraftRef.current)
          const hasUnflushedEdits =
            currentSerialized !== payloadSerialized &&
            currentSerialized !== savedSnapshotRef.current

          if (mountedRef.current && !confirmingDeleteRef.current && (pendingReason || hasUnflushedEdits)) {
            void saveNote(pendingReason ?? 'auto')
          } else if (
            !mountedRef.current &&
            persistedNoteRef.current &&
            (shouldFlushOnUnmount || pendingReason || hasUnflushedEdits) &&
            hasUnflushedEdits
          ) {
            void saveNote('auto')
          }
        }
      }
    },
    [userId],
  )

  // Debounced auto-save
  useEffect(() => {
    if (!isDirty || busyAction) return
    if (!isPersisted && !readyForAutoCreate) return
    const delay = isPersisted ? 1400 : 1700
    const timer = window.setTimeout(() => {
      void saveNote('auto')
    }, delay)
    return () => window.clearTimeout(timer)
  }, [busyAction, isDirty, isPersisted, readyForAutoCreate, saveNote, serializedDraft])

  // Flush dirty persisted note quietly if user switches notes before debounce fires,
  // or queue an unmount flush if a save is already in-flight.
  useEffect(() => {
    return () => {
      if (deletedRef.current) return
      if (saveInFlightRef.current) {
        flushOnSettleRef.current = true
        return
      }
      const target = persistedNoteRef.current
      if (!target) return
      const cur = latestDraftRef.current
      const curSerialized = serializeDraft(cur)
      if (curSerialized === savedSnapshotRef.current) return
      const resolvedTitle = cur.title.trim() || deriveNoteTitle(cur.content_md, cur.subject)
      const body: StudyNoteUpdate = {
        title: resolvedTitle,
        subject: cur.subject,
        chapter_id: cur.subject === target.subject ? target.chapter_id : null,
        content_md: cur.content_md,
        tags: parseTags(cur.tags),
        pinned: cur.pinned,
      }
      api
        .put<StudyNoteOut>('/api/notes/' + target.id, body)
        .then(({ data }) => {
          if (deletedRef.current) return
          clearLocalNoteDraftIfMatches(data.user_id, data.id, curSerialized)
          callbacksRef.current.onUpdated(data)
        })
        .catch(() => {
          /* sessionStorage copy preserves unsaved edits for next visit */
        })
    }
  }, [])

  // Ctrl/⌘+S shortcut (scoped strictly to visible Notes pane)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return
      const root = rootRef.current
      if (!root || root.closest('[hidden]')) return
      e.preventDefault()
      void saveNote('manual')
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [saveNote])

  function updateDraft(patch: Partial<NoteDraftFields>) {
    setDraft((prev) => ({ ...prev, ...patch }))
    if (error) setError('')
  }

  function togglePin() {
    const nextPinned = !draft.pinned
    const nextDraft = { ...draft, pinned: nextPinned }
    latestDraftRef.current = nextDraft
    setDraft(nextDraft)
    if (persistedNoteRef.current) {
      void saveNote('pin')
    }
  }

  function insertSnippet(snippet: string, selectText?: string) {
    if (viewMode === 'preview') setViewMode('write')
    const el = bodyTextareaRef.current
    const start = el?.selectionStart ?? draft.content_md.length
    const end = el?.selectionEnd ?? start
    if (draft.content_md.length - (end - start) + snippet.length > 100_000) {
      setError('笔记已达到 100,000 字上限。')
      return
    }
    const nextContent = draft.content_md.slice(0, start) + snippet + draft.content_md.slice(end)
    updateDraft({ content_md: nextContent })

    const selOffset = selectText ? snippet.indexOf(selectText) : -1
    const selStart = selOffset >= 0 ? start + selOffset : start + snippet.length
    const selEnd = selOffset >= 0 && selectText ? selStart + selectText.length : selStart

    requestAnimationFrame(() => {
      const target = bodyTextareaRef.current
      if (!target) return
      target.focus({ preventScroll: true })
      target.setSelectionRange(selStart, selEnd)
    })
  }

  function exportMarkdown() {
    const heading = draft.title.trim() || deriveNoteTitle(draft.content_md, draft.subject)
    const blob = new Blob([`# ${heading}\n\n${draft.content_md}`], {
      type: 'text/markdown;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const anchor = Object.assign(document.createElement('a'), {
      href: url,
      download: `${heading.replace(/[\\/:*?"<>|]/g, '_')}.md`,
    })
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  async function runAIAssist(action: AIAssistAction) {
    if (busyAction) return
    if (draft.content_md.trim().length < 5 || draft.content_md.length > 50_000) {
      setError('AI 笔记整理需要正文满 5 字且不超过 50,000 字。')
      return
    }
    setAiPopoverOpen(false)
    setBusyAction('ai')
    setError('')
    try {
      const body: NoteAIAssistRequest = {
        title: draft.title.trim() || deriveNoteTitle(draft.content_md, draft.subject),
        subject: draft.subject,
        content_md: draft.content_md,
        action,
      }
      const { data } = await api.post<NoteAIAssistResponse>('/api/notes/ai-assist', body)
      if (latestDraftRef.current.content_md.length + data.result_md.length + 2 > 100_000) {
        setError('追加整理结果后会超过 100,000 字，请适当精简正文。')
        return
      }
      setDraft((prev) => ({
        ...prev,
        content_md: prev.content_md.trimEnd() + '\n\n' + data.result_md,
      }))
      notify((data.mode === 'demo_engine' ? '演示引擎' : '实时大模型') + '已将整理结果追加至文末')
      requestAnimationFrame(() => {
        if (bodyTextareaRef.current) {
          bodyTextareaRef.current.scrollTop = bodyTextareaRef.current.scrollHeight
        }
      })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      if (mountedRef.current) setBusyAction('')
    }
  }

  async function handleDelete() {
    if (busyAction || confirmingDeleteRef.current) return
    const target = persistedNoteRef.current

    if (!target) {
      if (!hasRealContent && !saveInFlightRef.current) {
        deletedRef.current = true
        clearLocalNewDraftIfOwned(userId, originDraftKeyRef.current)
        onDiscardDraft()
        return
      }
      confirmingDeleteRef.current = true
      const ok = await confirmAction({
        title: '放弃这份草稿？',
        description: '当前草稿尚未保存到云端，放弃后内容将被清空且无法恢复。',
        confirmLabel: '放弃草稿',
        cancelLabel: '继续编辑',
        tone: 'danger',
      })
      confirmingDeleteRef.current = false
      if (!ok) {
        // Resume pending auto-save if edits remain dirty after canceling discard
        if (
          mountedRef.current &&
          !deletedRef.current &&
          serializeDraft(latestDraftRef.current) !== savedSnapshotRef.current &&
          (persistedNoteRef.current || readyForAutoCreate)
        ) {
          void saveNote('auto')
        }
        return
      }
      deletedRef.current = true
      clearLocalNewDraftIfOwned(userId, originDraftKeyRef.current)

      // Reconcile if auto-creation POST resolved while the confirm dialog was open
      const promoted = persistedNoteRef.current
      if (promoted) {
        setBusyAction('delete')
        setError('')
        try {
          await api.delete('/api/notes/' + promoted.id)
          try {
            sessionStorage.removeItem(noteStorageKey(promoted.user_id, promoted.id))
          } catch {
            /* ignore */
          }
          onDeleted(promoted.id, { silent: true })
          notify('已放弃草稿')
        } catch (e) {
          deletedRef.current = false
          if (mountedRef.current) {
            setError(errorMessage(e))
            setBusyAction('')
          }
        }
        return
      }

      // If auto-create POST is still in-flight, saveNote sees deletedRef.current and cleans it up on settle
      onDiscardDraft()
      return
    }

    confirmingDeleteRef.current = true
    const ok = await confirmAction({
      title: '删除这篇笔记？',
      description: `「${draft.title.trim() || target.title}」将被永久移除，此操作无法撤销。`,
      confirmLabel: '确认删除',
      cancelLabel: '取消',
      tone: 'danger',
    })
    confirmingDeleteRef.current = false
    if (!ok) return

    setBusyAction('delete')
    setError('')
    try {
      await api.delete('/api/notes/' + target.id)
      deletedRef.current = true
      try {
        sessionStorage.removeItem(noteStorageKey(target.user_id, target.id))
      } catch {
        /* ignore */
      }
      onDeleted(target.id)
    } catch (e) {
      if (mountedRef.current) {
        setError(errorMessage(e))
        setBusyAction('')
      }
    }
  }

  const aiDisabled =
    Boolean(busyAction) || draft.content_md.trim().length < 5 || draft.content_md.length > 50_000
  const charCount = countChars(draft.content_md)
  const parsedTags = parseTags(draft.tags)

  const statusMeta =
    saveState === 'saving'
      ? { tone: 'saving', label: '保存中…' }
      : saveState === 'error'
        ? { tone: 'error', label: '保存失败' }
        : isDirty
          ? { tone: 'draft', label: '未保存草稿' }
          : isPersisted
            ? { tone: 'saved', label: '已保存' }
            : { tone: 'idle', label: '未保存草稿' }

  return (
    <div ref={rootRef} className="notes-editor-shell">
      {/* Hairline Sticky Toolbar */}
      <header className="notes-toolbar">
        <div className="notes-toolbar-left">
          <TactileButton
            variant="ghost"
            size="xs"
            className="notes-drawer-btn"
            iconLeft={<PanelLeft size={15} />}
            onClick={onOpenDrawer}
          >
            目录
          </TactileButton>

          <SegmentedControl<EditorViewMode>
            options={VIEW_MODE_OPTIONS}
            value={viewMode}
            onChange={setViewMode}
            size="xs"
            tone="paper"
            ariaLabel="编辑器视图模式"
            className="notes-mode-seg"
          />
        </div>

        <div className="notes-toolbar-right">
          {isDirty && hasRealContent && (
            <TactileButton
              variant="primary"
              size="xs"
              loading={saveState === 'saving'}
              disabled={Boolean(busyAction)}
              iconLeft={<Save size={13} />}
              title="保存笔记 (Ctrl/⌘+S)"
              onClick={() => void saveNote('manual')}
            >
              保存
            </TactileButton>
          )}

          <OriginPopover
            open={aiPopoverOpen}
            onOpenChange={setAiPopoverOpen}
            side="bottom"
            align="end"
            sideOffset={8}
            contentClassName="notes-ai-popover"
            ariaLabel="AI 笔记整理"
            trigger={
              <TactileButton
                variant="ghost"
                size="xs"
                className="notes-indigo-btn"
                loading={busyAction === 'ai'}
                disabled={Boolean(busyAction)}
                iconLeft={<NotebookPen size={14} />}
              >
                AI 整理
              </TactileButton>
            }
          >
            <div className="notes-ai-menu">
              <div className="notes-ai-menu-head">
                <span className="notes-ai-menu-title">AI 笔记整理</span>
                <span className="notes-ai-menu-hint">
                  {draft.content_md.trim().length < 5
                    ? `正文需满 5 字（当前 ${draft.content_md.trim().length} 字）`
                    : '结果将追加到文末'}
                </span>
              </div>

              <div className="notes-ai-menu-list">
                {AI_ASSIST_ITEMS.map(({ id, label, desc, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className="notes-ai-menu-item"
                    disabled={aiDisabled}
                    onClick={() => void runAIAssist(id)}
                  >
                    <span className="notes-ai-menu-icon" aria-hidden="true">
                      <Icon size={14} />
                    </span>
                    <span className="notes-ai-menu-copy">
                      <strong>{label}</strong>
                      <span>{desc}</span>
                    </span>
                  </button>
                ))}
              </div>

              <div className="notes-ai-menu-sep" aria-hidden="true" />

              <button
                type="button"
                className="notes-ai-menu-copilot"
                onClick={() => {
                  setAiPopoverOpen(false)
                  askCopilot(
                    `请帮我检查笔记《${draft.title.trim() || '当前学习笔记'}》的推导逻辑与易错点。\n` +
                      draft.content_md.slice(0, 2300),
                    draft.subject,
                  )
                }}
              >
                <NotebookPen size={13} aria-hidden="true" />
                <span>问 AI 导师检查推导与易错点</span>
              </button>
            </div>
          </OriginPopover>

          <button
            type="button"
            className={'notes-tool-icon' + (draft.pinned ? ' is-pinned' : '')}
            disabled={Boolean(busyAction)}
            aria-label={draft.pinned ? '取消置顶' : '置顶笔记'}
            aria-pressed={draft.pinned}
            title={draft.pinned ? '取消置顶' : '置顶笔记'}
            onClick={togglePin}
          >
            <Star size={15} fill={draft.pinned ? 'currentColor' : 'none'} />
          </button>

          <button
            type="button"
            className="notes-tool-icon"
            disabled={!hasRealContent}
            aria-label="导出 Markdown"
            title="导出 Markdown (.md)"
            onClick={exportMarkdown}
          >
            <Download size={15} />
          </button>

          <button
            type="button"
            className="notes-tool-icon notes-tool-icon--danger"
            disabled={Boolean(busyAction)}
            aria-label={isPersisted ? '删除笔记' : '放弃草稿'}
            title={isPersisted ? '删除笔记' : '放弃草稿'}
            onClick={() => void handleDelete()}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </header>

      {/* Editorial Reading & Writing Sheet */}
      <div className={'notes-folio-wrap' + (viewMode === 'split' ? ' notes-folio-wrap--split' : '')}>
        {error && <ErrorNotice error={error} />}

        <AnimatePresence initial={false}>
          {recoveredNotice && (
            <motion.div
              className="notes-recovery-banner"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              role="status"
            >
              <span>已恢复上次未保存的本地草稿</span>
              <div className="notes-recovery-actions">
                {!isPersisted && (
                  <button
                    type="button"
                    className="notes-inline-link"
                    onClick={() => {
                      try {
                        sessionStorage.removeItem(draftStorageKey(userId))
                      } catch {
                        /* ignore */
                      }
                      setDraft({
                        title: '',
                        subject: defaultSubject,
                        tags: '',
                        pinned: false,
                        content_md: '',
                      })
                      setRecoveredNotice(false)
                      requestAnimationFrame(() => titleInputRef.current?.focus())
                    }}
                  >
                    清空重写
                  </button>
                )}
                <button
                  type="button"
                  className="notes-inline-link"
                  onClick={() => setRecoveredNotice(false)}
                >
                  知道了
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Borderless inline serif title — directly editable in every view mode */}
        <div className="notes-title-block">
          <input
            ref={titleInputRef}
            type="text"
            className="notes-title-input"
            aria-label="笔记标题"
            placeholder="无标题笔记"
            maxLength={200}
            value={draft.title}
            onChange={(e) => updateDraft({ title: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (viewMode === 'preview') setViewMode('write')
                requestAnimationFrame(() => bodyTextareaRef.current?.focus())
              }
            }}
          />
          {draft.title.includes('$') && (
            <div className="notes-title-math-preview" aria-label="标题公式预览">
              <MathText text={draft.title} />
            </div>
          )}

          {/* Quiet metadata line: edit time · subject · save status */}
          <div className="notes-meta-row">
            <span className="notes-meta-time">
              {updatedAt ? formatEditedMeta(updatedAt) : '新建本地草稿'}
            </span>

            <span className="notes-meta-sep" aria-hidden="true">·</span>

            <div className="notes-meta-subject">
              <span
                className={`notes-subj-dot notes-subj-dot--${draft.subject}`}
                aria-hidden="true"
              />
              <SelectField
                value={draft.subject}
                onChange={(val) => {
                  if (isValidSubject(val)) updateDraft({ subject: val })
                }}
                options={SUBJECT_SELECT_OPTIONS}
                size="sm"
                ariaLabel="笔记学科"
                className="notes-subject-select"
              />
            </div>

            <span className="notes-meta-sep" aria-hidden="true">·</span>

            <span
              role="status"
              aria-live="polite"
              className={`notes-status-pill notes-status-pill--${statusMeta.tone}`}
            >
              {statusMeta.tone === 'saved' ? (
                <Check size={11} strokeWidth={2.4} aria-hidden="true" />
              ) : (
                <span className="notes-status-dot" aria-hidden="true" />
              )}
              <span>{statusMeta.label}</span>
            </span>

            {charCount > 0 && (
              <span className="notes-meta-count" aria-label="正文字数">
                {charCount.toLocaleString('zh-CN')} 字
              </span>
            )}
          </div>

          {/* Quiet tags strip */}
          <div className="notes-tags-row">
            <Hash size={12} className="notes-tags-icon" aria-hidden="true" />
            {viewMode === 'preview' && parsedTags.length > 0 ? (
              <div className="notes-tags-chips">
                {parsedTags.map((tag) => (
                  <span key={tag} className="notes-marginal-tag">
                    <MathText text={tag} />
                  </span>
                ))}
                <button
                  type="button"
                  className="notes-tags-edit-btn"
                  onClick={() => setViewMode('write')}
                >
                  编辑标签
                </button>
              </div>
            ) : (
              <input
                type="text"
                className="notes-tags-input"
                aria-label="笔记标签"
                placeholder="添加标签，用逗号分隔（如：导数放缩，易错点）…"
                value={draft.tags}
                onChange={(e) => updateDraft({ tags: e.target.value })}
              />
            )}
          </div>
        </div>

        {/* Quick-insert formula chips in write / split modes */}
        {viewMode !== 'preview' && (
          <div className="notes-chips-bar" role="toolbar" aria-label="快捷插入公式与结构">
            <div className="notes-chips-list">
              {FORMULA_CHIPS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="notes-formula-chip"
                  disabled={Boolean(busyAction)}
                  onClick={() => insertSnippet(item.snippet, item.select)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="notes-shortcut-hint" aria-hidden="true">
              Ctrl / ⌘ + S 保存
            </span>
          </div>
        )}

        {/* Writing / Split / Preview Body */}
        {viewMode === 'preview' ? (
          <div className="notes-preview-surface">
            {draft.content_md.trim() ? (
              <MarkdownMath className="folio-prose" markdown={draft.content_md} />
            ) : (
              <button
                type="button"
                className="notes-empty-body-prompt"
                onClick={() => {
                  setViewMode('write')
                  requestAnimationFrame(() => bodyTextareaRef.current?.focus())
                }}
              >
                <PenLine size={15} aria-hidden="true" />
                <span>点击此处开始撰写笔记，支持 Markdown 与 KaTeX 数学公式…</span>
              </button>
            )}
          </div>
        ) : viewMode === 'split' ? (
          <div className="notes-split-grid">
            <div className="notes-split-col">
              <div className="notes-pane-label">Markdown / LaTeX</div>
              <textarea
                ref={bodyTextareaRef}
                className="notes-body-textarea notes-body-textarea--split"
                aria-label="笔记正文"
                placeholder="从一道错题、一条推导或关键结论写起… 支持 $x^2$ 与 $$...$$ 公式"
                maxLength={100_000}
                disabled={Boolean(busyAction)}
                data-scroll-area="true"
                value={draft.content_md}
                onChange={(e) => updateDraft({ content_md: e.target.value })}
              />
            </div>
            <div className="notes-split-col notes-split-col--preview" data-scroll-area="true">
              <div className="notes-pane-label">实时排版预览</div>
              {draft.content_md.trim() ? (
                <MarkdownMath className="folio-prose" markdown={draft.content_md} />
              ) : (
                <p className="notes-split-placeholder">在左侧输入文字或公式，这里将实时呈现排版效果。</p>
              )}
            </div>
          </div>
        ) : (
          <div className="notes-write-surface">
            <textarea
              ref={bodyTextareaRef}
              className="notes-body-textarea"
              aria-label="笔记正文"
              placeholder="从一道错题、一条推导或关键结论写起… 支持 $x^2$ 行内公式与 $$...$$ 独立公式块"
              maxLength={100_000}
              disabled={Boolean(busyAction)}
              data-scroll-area="true"
              value={draft.content_md}
              onChange={(e) => updateDraft({ content_md: e.target.value })}
            />
          </div>
        )}

        {/* Quiet archival footnote action */}
        <footer className="notes-folio-foot">
          <button
            type="button"
            className="notes-copilot-link"
            onClick={() =>
              askCopilot(
                `请帮我检查笔记《${draft.title.trim() || '当前学习笔记'}》的推导和易错点。\n` +
                  draft.content_md.slice(0, 2300),
                draft.subject,
              )
            }
          >
            <NotebookPen size={13} aria-hidden="true" />
            <span>问 AI 导师检查推导</span>
          </button>

          {viewMode === 'preview' && draft.content_md.trim() && (
            <button
              type="button"
              className="notes-inline-muted-btn"
              onClick={() => {
                setViewMode('write')
                requestAnimationFrame(() => bodyTextareaRef.current?.focus())
              }}
            >
              <PenLine size={12} aria-hidden="true" />
              <span>继续编辑</span>
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
