import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowUpRight,
  BookMarked,
  BookOpenText,
  Compass,
  FileCheck2,
  FlaskConical,
  Layers,
  LibraryBig,
  Map as MapIcon,
  NotebookPen,
  Orbit,
  ScanLine,
  Users,
  type LucideIcon,
} from 'lucide-react'
import {
  FolioTabs,
  SPRING_CARD,
  useHoverCapable,
  type FolioTabItem,
} from '../design'
import { Loading, useWorkspace } from '../ui'
import KnowledgeGraph from './KnowledgeGraph'
import FlashcardsDeck from './FlashcardsDeck'

const WrongBook = lazy(() => import('./WrongBook'))
const NotesStudio = lazy(() => import('./NotesStudio'))
const Classes = lazy(() => import('../Classes'))

type HubTab = 'graph' | 'flashcards' | 'wrong' | 'notes' | 'classes' | 'archive'

const VALID_TABS = new Set<HubTab>(['graph', 'flashcards', 'wrong', 'notes', 'classes', 'archive'])
const NOTES_SUB_TABS = new Set(['directory', 'resources', 'bank'])

const HUB_TABS: ReadonlyArray<FolioTabItem<HubTab>> = [
  { id: 'graph', label: '个人知识星图', icon: <Orbit size={14} /> },
  { id: 'flashcards', label: '每日复习卡', icon: <Layers size={14} /> },
  { id: 'wrong', label: '错题手账', icon: <BookMarked size={14} /> },
  { id: 'notes', label: '学习笔记', icon: <NotebookPen size={14} /> },
  { id: 'classes', label: '我的班级', icon: <Users size={14} /> },
  { id: 'archive', label: '课本与考情', icon: <LibraryBig size={14} /> },
]

interface ArchiveEntry {
  marker: string
  title: string
  path: string
  tag: string
  description: string
  Icon: LucideIcon
  accent: string
}

const ARCHIVE_ENTRIES: ReadonlyArray<ArchiveEntry> = [
  {
    marker: '§ 01',
    title: '课本精读',
    path: '/textbooks',
    tag: '教材与例题',
    description: '按高中数理化教材章节逐节精读概念、推导主线与典型例题。',
    Icon: BookOpenText,
    accent: 'var(--indigo, #23486A)',
  },
  {
    marker: '§ 02',
    title: '全国考情地图',
    path: '/provinces',
    tag: '31 省命题结构',
    description: '查阅各省新课标与自主命题考纲权重、选考组合与高频考点。',
    Icon: MapIcon,
    accent: 'var(--vermilion, #B84A32)',
  },
  {
    marker: '§ 03',
    title: '真题与模拟测验',
    path: '/exams',
    tag: '限时训练',
    description: '完成专题卷与历年真题演练，支持自动批改与逐题步骤回溯。',
    Icon: FileCheck2,
    accent: 'var(--emerald, #2B6E57)',
  },
  {
    marker: '§ 04',
    title: '数理化仿真工坊',
    path: '/subjects/physics',
    tag: '自由实验台',
    description: '直接打开数学函数、物理动力学与化学平衡仿真台自由调参。',
    Icon: FlaskConical,
    accent: 'var(--brass, #B67822)',
  },
  {
    marker: '§ 05',
    title: '拍照解题与专项巩固',
    path: '/snap',
    tag: '识图诊断',
    description: '上传题目照片快速定位思路卡点，生成配套变式巩固练习。',
    Icon: ScanLine,
    accent: 'var(--indigo, #23486A)',
  },
  {
    marker: '§ 06',
    title: '探索科学展馆',
    path: '/gallery',
    tag: '实验手稿库',
    description: '浏览经过校验的数理化交互实验手稿，一键复刻进自己的书房。',
    Icon: Compass,
    accent: 'var(--vermilion, #B84A32)',
  },
]

function ArchiveShelf() {
  const navigate = useNavigate()
  const canHover = useHoverCapable()

  return (
    <section className="max-w-5xl mx-auto space-y-5 pb-10">
      <div className="space-y-1">
        <div className="orrery-section-num">§ 典籍与参考</div>
        <h2
          className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink,#1B1A17)]"
          style={{ fontFamily: 'var(--font-serif)' }}
        >
          课本、考情与专项工具
        </h2>
        <p className="m-0 text-[14px] text-[var(--muted,#7B7263)]">
          所有教材精读、考区考情、真题测验与仿真实验入口都收纳于此，随手取用。
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {ARCHIVE_ENTRIES.map((item) => {
          const Icon = item.Icon
          return (
            <motion.button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              whileHover={canHover ? { y: -3 } : undefined}
              transition={SPRING_CARD}
              className="group text-left rounded-[var(--radius-lg,14px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface,#FCF9F2)] p-5 shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-200 hover:border-[var(--line-strong,#C5B9A1)] hover:shadow-[var(--shadow-hover)] cursor-pointer flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="orrery-section-num">{item.marker}</span>
                  <span className="text-[11.5px] text-[var(--muted,#7B7263)]">{item.tag}</span>
                </div>

                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex items-center justify-center w-8 h-8 rounded-[var(--radius-sm,6px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface-2,#EFE8D9)] shrink-0"
                    style={{ color: item.accent }}
                  >
                    <Icon size={16} strokeWidth={1.9} />
                  </span>
                  <h3
                    className="m-0 text-[17px] font-semibold text-[var(--ink,#1B1A17)] group-hover:text-[var(--indigo,#23486A)] transition-colors"
                    style={{ fontFamily: 'var(--font-serif)' }}
                  >
                    {item.title}
                  </h3>
                </div>

                <p className="m-0 text-[13.5px] leading-[1.6] text-[var(--ink-2,#4A443A)]">
                  {item.description}
                </p>
              </div>

              <div className="pt-3 border-t border-[var(--line,#DFD7C5)] flex items-center justify-between text-[12px] font-medium text-[var(--indigo,#23486A)]">
                <span>打开</span>
                <ArrowUpRight
                  size={14}
                  className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                />
              </div>
            </motion.button>
          )
        })}
      </div>
    </section>
  )
}

export default function MyStudyHub() {
  const { user, provinces } = useWorkspace()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')

  // Preserve `notes` hub tab if embedded NotesStudio updates `?tab=` to its own sub-tabs (`directory`/`resources`/`bank` or empty)
  const [stickyNotes, setStickyNotes] = useState(false)
  const prevRawTabRef = useRef<string | null>(rawTab)

  useEffect(() => {
    const prev = prevRawTabRef.current
    if (rawTab && NOTES_SUB_TABS.has(rawTab)) {
      setStickyNotes(true)
    } else if (!rawTab && prev && (NOTES_SUB_TABS.has(prev) || prev === 'notes')) {
      setStickyNotes(true)
    } else if (rawTab && VALID_TABS.has(rawTab as HubTab) && rawTab !== 'notes') {
      setStickyNotes(false)
    }
    prevRawTabRef.current = rawTab
  }, [rawTab])

  const activeTab: HubTab =
    rawTab && VALID_TABS.has(rawTab as HubTab)
      ? (rawTab as HubTab)
      : rawTab && NOTES_SUB_TABS.has(rawTab)
        ? 'notes'
        : !rawTab && stickyNotes
          ? 'notes'
          : 'graph'

  function handleTabChange(nextTab: HubTab) {
    setStickyNotes(nextTab === 'notes')
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('tab', nextTab)
        return next
      },
      { replace: true },
    )
  }

  const provName = provinces.find((p) => p.code === user.province_code)?.name?.split(/[（(]/)[0]
  const displayName = user.display_name.split(/[（(]/)[0]

  return (
    <div className="max-w-6xl mx-auto px-1 space-y-5">
      {/* Calm Editorial Masthead + Unified FolioTabs */}
      <header className="space-y-3.5 pt-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="orrery-section-num">§ 我的 · 书房藏书阁</span>
            <h1
              className="m-0 text-[22px] sm:text-[25px] font-semibold tracking-[-0.02em] text-[var(--ink,#1B1A17)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              {displayName}的书房
            </h1>
          </div>

          {(provName || user.grade) && (
            <span className="text-[12.5px] text-[var(--muted,#7B7263)]">
              {[provName, user.grade].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>

        <div className="border-b border-[var(--line,#DFD7C5)] overflow-x-auto overflow-y-hidden orrery-no-scrollbar pb-[1px]">
          <FolioTabs
            items={HUB_TABS}
            value={activeTab}
            onChange={handleTabChange}
            layoutId="orrery-my-study-hub-tabs"
            variant="underline"
            accent="vermilion"
            size="sm"
            ariaLabel="我的书房藏书阁栏目"
            className="!border-b-0 min-w-max"
          />
        </div>
      </header>

      {/* Smooth AnimatePresence Tab Content Stage */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
        >
          {activeTab === 'graph' && <KnowledgeGraph />}
          {activeTab === 'flashcards' && <FlashcardsDeck embedded />}
          {activeTab === 'wrong' && (
            <Suspense fallback={<Loading />}>
              <WrongBook embedded />
            </Suspense>
          )}
          {activeTab === 'notes' && (
            <Suspense fallback={<Loading />}>
              <NotesStudio />
            </Suspense>
          )}
          {activeTab === 'classes' && (
            <Suspense fallback={<Loading />}>
              <Classes embedded />
            </Suspense>
          )}
          {activeTab === 'archive' && <ArchiveShelf />}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
