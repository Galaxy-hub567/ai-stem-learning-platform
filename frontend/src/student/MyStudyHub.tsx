import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { Link, Route, Routes, useLocation, useNavigate, type Location } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { FolioTabs, type FolioTabItem } from '../design'
import { Loading, useWorkspace } from '../ui'
import './studyFolio.css'

const KnowledgeGraph = lazy(() => import('./KnowledgeGraph'))
const FlashcardsDeck = lazy(() => import('./FlashcardsDeck'))
const WrongBook = lazy(() => import('./WrongBook'))
const NotesStudio = lazy(() => import('./NotesStudio'))
const PersonalVaultPage = lazy(() => import('../personal/PersonalVaultPage'))
const Classes = lazy(() => import('../Classes'))

type HubTab = 'graph' | 'review' | 'notes' | 'vault'
type ReviewKind = 'cards' | 'wrong'
type Page = 'graph' | ReviewKind | 'notes' | 'vault' | 'classes'

const tabs: ReadonlyArray<FolioTabItem<HubTab>> = [
  { id: 'graph', label: '图谱' },
  { id: 'review', label: '复习' },
  { id: 'notes', label: '笔记' },
  { id: 'vault', label: '资料库' },
]
const kinds: ReadonlyArray<FolioTabItem<ReviewKind>> = [
  { id: 'cards', label: '今日闪卡' },
  { id: 'wrong', label: '错题重做' },
]
const pages = {
  graph: <KnowledgeGraph />,
  cards: <FlashcardsDeck embedded />,
  wrong: <WrongBook embedded />,
  notes: <NotesStudio />,
  vault: <PersonalVaultPage />,
  classes: <Classes embedded />,
}
const paths = { graph: '/me', review: '/me/review', notes: '/me/notes', vault: '/me/vault' }

// NotesStudio reads tab, while its embedded Knowledge view reads section.
// Keep those local to the document even when another workspace changes the URL.
function documentLocation(location: Location) {
  const params = new URLSearchParams(location.search)
  const tab = params.get('tab') || params.get('section')
  if (!tab || !['directory', 'resources', 'bank'].includes(tab)) return location
  params.set('tab', tab)
  params.set('section', tab)
  return { ...location, search: '?' + params.toString() }
}

export default function MyStudyHub() {
  const { user } = useWorkspace()
  const location = useLocation()
  const navigate = useNavigate()
  const path = location.pathname.replace(/\/+$/, '')
  const params = new URLSearchParams(location.search)
  const review = path === paths.review
  const kind: ReviewKind = params.get('kind') === 'wrong' ? 'wrong' : 'cards'
  const page: Page = review
    ? kind
    : path === paths.notes
      ? 'notes'
      : path === paths.vault
        ? 'vault'
        : path === '/me/classes'
          ? 'classes'
          : 'graph'
  const tab: HubTab = review
    ? 'review'
    : page === 'notes'
      ? 'notes'
      : page === 'vault'
        ? 'vault'
        : 'graph'
  const visited = useRef<Partial<Record<Page, Location>>>({})
  const lastReview = useRef<ReviewKind>('cards')
  const scroll = useRef<Partial<Record<Page, number>>>({})

  useLayoutEffect(() => {
    visited.current[page] = location
    if (review) lastReview.current = kind
  }, [page, location, review, kind])

  useLayoutEffect(() => {
    window.scrollTo({ top: scroll.current[page] ?? 0, behavior: 'instant' })
    const remember = () => { scroll.current[page] = window.scrollY }
    window.addEventListener('scroll', remember, { passive: true })
    return () => window.removeEventListener('scroll', remember)
  }, [page])

  // The existing deck and graph bind shortcuts on window. Keep hidden panels
  // from rating a card or clearing a selection while another page is active.
  useEffect(() => {
    function scopeShortcuts(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target instanceof HTMLElement ? e.target : null
      const overlay = target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
      const spaceOnControl = e.code === 'Space' && target?.closest('button, a, [role="tab"]')
      const deckKey = e.code === 'Space' || /^[1-4h]$/i.test(e.key)
      const graphKey = e.key === '/' || e.key === 'Escape'
      const composing = e.isComposing || e.keyCode === 229
      if ((deckKey && (page !== 'cards' || overlay || spaceOnControl || composing)) ||
          (graphKey && (page !== 'graph' || overlay || composing))) {
        e.stopPropagation()
      }
    }
    document.addEventListener('keydown', scopeShortcuts)
    return () => document.removeEventListener('keydown', scopeShortcuts)
  }, [page])

  function openTab(next: HubTab) {
    const last = visited.current[next === 'review' ? lastReview.current : next]
    navigate(last ? last.pathname + last.search + last.hash : paths[next])
  }

  function switchReview(next: ReviewKind) {
    params.set('kind', next)
    navigate({ pathname: paths.review, search: params.toString(), hash: location.hash })
  }

  return (
    <div className="study-hub mx-auto w-full max-w-[1280px]">
      <header className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-[var(--line)] pb-3">
        <h1 className="m-0 min-w-0 max-w-[70%] truncate font-sans text-[22px] font-medium tracking-tight text-[var(--ink)] sm:max-w-[42%] sm:text-[25px]">
          {(user?.display_name || '我').split(/[（(]/)[0]}的学习
        </h1>
        <div className="order-last w-full sm:order-none sm:w-auto">
          {page === 'classes' ? (
            <Link to="/me" className="link text-sm">返回图谱</Link>
          ) : (
            <FolioTabs
              items={tabs}
              value={tab}
              onChange={openTab}
              variant="underline"
              accent="indigo"
              size="sm"
              ariaLabel="我的栏目"
            />
          )}
        </div>
        {page !== 'classes' && (
          <Link to="/me/classes" className="ml-auto inline-flex items-center gap-1 py-1 text-sm text-[var(--ink-2)] hover:text-[var(--indigo)]">
            我的班级 <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        )}
      </header>

      {review && (
        <div className="mb-3 flex">
          <FolioTabs items={kinds} value={kind} onChange={switchReview} variant="underline"
            size="sm" accent="brass" ariaLabel="复习方式" />
        </div>
      )}

      {(Object.keys(pages) as Page[]).map((id) => {
        const current = id === page
        const saved = current ? location : visited.current[id]
        if (!saved) return null
        return (
          <div key={id} hidden={!current} data-study-page={id}>
            <Suspense fallback={<Loading />}>
              <Routes location={id === 'notes' ? documentLocation(saved) : saved}>
                <Route path="*" element={pages[id]} />
              </Routes>
            </Suspense>
          </div>
        )
      })}
    </div>
  )
}
