import { commandShortcut } from './platform'
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import {
  BookMarked,
  BookOpen,
  BookOpenText,
  Bot,
  Check,
  ChevronRight,
  CloudOff,
  Command as CommandIcon,
  Compass,
  Database,
  FileCheck2,
  Files,
  FlaskConical,
  FolderKanban,
  History,
  LampDesk,
  Layers,
  LayoutDashboard,
  LibraryBig,
  ListChecks,
  LogIn,
  LogOut,
  Map,
  MapPin,
  Menu,
  MessageSquare,
  NotebookPen,
  Orbit,
  PenLine,
  Plus,
  RefreshCw,
  ScanLine,
  School,
  Search,
  Server,
  Settings2,
  Sparkles,
  Sun,
  Type,
  Users,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  api,
  clearAuthToken,
  errorMessage,
  getActiveBaseUrl,
  getAuthToken,
  getStoredUserId,
  selectUser,
  setAuthToken,
  setStoredUserId,
  tokenStorageKey,
  type ServerHealthInfo,
} from './api'
import {
  CommandPalette,
  FolioTabs,
  OriginPopover,
  SPRING_TACTILE,
  SpatialDrawer,
  TAP_PRESS,
  useTactileFeedback,
  type CommandPaletteItem,
  type FolioTabItem,
} from './design'
import { DashboardSkeleton, ErrorNotice, Empty, Loading, MathText, useLoad, WorkspaceContext } from './ui'
import { isActiveTaskStatus, isModelConfigError, taskStatusMeta, taskTypeLabel } from './taskStatus'
import type { AsyncTaskOut, ProvinceOut, UserOut } from './types'
import CopilotDrawer, { askCopilot } from './CopilotDrawer'
import AuthModal from './AuthModal'
import BrandMark from './BrandMark'
import ServerConnectionDrawer from './ServerConnectionDrawer'
import WelcomeLanding from './WelcomeLanding'
import { ModelSettings, ProvinceSettings } from './Settings'
import { applyReadingFont, getReadingFont, type ReadingFontMode } from './fonts'

const SubjectHall = lazy(() => import('./subjects/SubjectHall'))
const TextbookStudio = lazy(() => import('./TextbookStudio'))
const LearnStudio = lazy(() => import('./student/LearnStudio'))
const MyStudyHub = lazy(() => import('./student/MyStudyHub'))
const ShareArtifactPage = lazy(() => import('./ShareArtifactPage'))
const GalleryPage = lazy(() => import('./GalleryPage'))
const Classes = lazy(() => import('./Classes'))
const Exams = lazy(() => import('./student/Exams'))
const SnapSolve = lazy(() => import('./student/SnapSolve'))
const Knowledge = lazy(() => import('./student/Knowledge'))
const Teacher = lazy(() => import('./teacher/Dashboard'))
const Resources = lazy(() => import('./teacher/Resources'))
const Studio = lazy(() => import('./teacher/Studio'))
const Review = lazy(() => import('./teacher/Review'))
const ProvincesHub = lazy(() => import('./ProvincesHub'))

type ThemeWorld = 'paper' | 'night-lamp'
type StudentSpace = 'learn' | 'exams' | 'explore' | 'me'
type NavItem = [string, string, LucideIcon]

function normalizeTheme(raw: string | null | undefined): ThemeWorld {
  if (raw === 'night-lamp') return 'night-lamp'
  return 'paper'
}

const studentSpaces: ReadonlyArray<FolioTabItem<StudentSpace>> = [
  {
    id: 'learn',
    label: '学习',
    title: '学习',
    ariaLabel: '学习',
    icon: <BookOpenText size={18} strokeWidth={1.75} />,
  },
  {
    id: 'exams',
    label: '测验',
    title: '测验与作业',
    ariaLabel: '测验与作业',
    icon: <FileCheck2 size={18} strokeWidth={1.75} />,
  },
  {
    id: 'explore',
    label: '探索',
    title: '探索 · 科学展馆',
    ariaLabel: '探索',
    icon: <Compass size={18} strokeWidth={1.75} />,
  },
  {
    id: 'me',
    label: '我的',
    title: '我的',
    ariaLabel: '我的',
    icon: <FolderKanban size={18} strokeWidth={1.75} />,
  },
]

const spacePathMap: Record<StudentSpace, string> = {
  learn: '/learn',
  exams: '/exams',
  explore: '/explore',
  me: '/me',
}

const teacherNav: NavItem[] = [
  ['/teacher', '教研总览', LayoutDashboard],
  ['/teacher/classes', '班级管理', Users],
  ['/explore', '科学展馆', Compass],
  ['/teacher/resources', 'AI 课本与资源', Files],
  ['/teacher/studio', '试卷工坊', PenLine],
  ['/teacher/review', '答卷复核', FileCheck2],
  ['/teacher/provinces', '全国考情地图', Map],
  ['/subjects/math', '三科演示实验室', FlaskConical],
]

const subjectCn: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
}

const accountInk = {
  background: 'color-mix(in srgb, var(--indigo) 8%, var(--surface))',
  color: 'color-mix(in srgb, var(--ink) 65%, var(--indigo))',
  borderColor: 'color-mix(in srgb, var(--brass) 40%, var(--line))',
  boxShadow: 'none',
}

function TasksDrawer({
  open,
  onOpenChange,
  onOpenModelSettings,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  onOpenModelSettings: () => void
}) {
  const { data, loading, error, reload } = useLoad(
    async () => (open ? (await api.get<AsyncTaskOut[]>('/api/tasks')).data : []),
    [open],
  )
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const go = useNavigate()

  async function handleCancelTask(taskId: string) {
    setCancellingId(taskId)
    try {
      const { data } = await api.post<AsyncTaskOut>('/api/tasks/' + encodeURIComponent(taskId) + '/cancel')
      if (data.status === 'cancelled') toast.success('已取消该后台任务')
      else toast.info('任务状态：' + taskStatusMeta(data.status).label)
      reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setCancellingId(null)
    }
  }

  useEffect(() => {
    if (!open || !data?.some((t) => isActiveTaskStatus(t.status))) return
    const id = window.setTimeout(reload, 4000)
    return () => window.clearTimeout(id)
  }, [open, data, reload])

  return (
    <SpatialDrawer
      open={open}
      onOpenChange={onOpenChange}
      direction="right"
      title="任务中心"
      description="查看最近后台出题、讲义生成与简答题评分状态"
    >
      <div className="row justify-between mb-4">
        <span className="muted text-[13px]">最近的后台任务</span>
        <button type="button" className="btn" onClick={reload} disabled={loading}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      {loading && !data?.length && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {!loading && data?.length === 0 && (
        <Empty title="还没有后台任务" description="出题、讲义和简答题评分进度会显示在这里。" />
      )}
      {data?.map((t) => {
        const { submission_id, quiz_id, resource_id } = t.result ?? {}
        const statusMeta = taskStatusMeta(t.status)
        const isCancelled = t.status === 'cancelled'
        const isFailed = t.status === 'failed'
        const needsModel = isFailed && isModelConfigError(t.error_msg)
        let action: [string, string] | undefined
        if (t.task_type === 'adaptive_topup' && t.status === 'succeeded')
          action = ['/adaptive', '前往巩固练习']
        else if (t.task_type === 'generate_guide' && resource_id)
          action = ['/teacher/resources?preview=' + resource_id, '查看讲义']
        else if (submission_id) action = ['/exams/review/' + submission_id, '查看评分']
        else if (quiz_id && t.task_type === 'generate_quiz')
          action = ['/teacher/studio?quiz=' + quiz_id, '查看试卷']
        else if (t.task_type === 'generate_quiz' && (isActiveTaskStatus(t.status) || isFailed || isCancelled))
          action = ['/teacher/studio?task=' + encodeURIComponent(t.task_id), '查看出题任务']
        else if (quiz_id && t.task_type === 'remediate_wrong')
          action = ['/exams/take/' + quiz_id + '?mode=remediation', '进入巩固测验']

        return (
          <div key={t.task_id} className="border-t border-[var(--line)] py-3.5">
            <div className="row justify-between">
              <strong className="text-sm">{taskTypeLabel(t.task_type)}</strong>
              <div className="row gap-2">
                {isActiveTaskStatus(t.status) && (
                  <button
                    type="button"
                    className="link text-[12.5px] text-[var(--crimson)]"
                    disabled={cancellingId === t.task_id}
                    onClick={() => void handleCancelTask(t.task_id)}
                  >
                    {cancellingId === t.task_id ? '取消中…' : '取消'}
                  </button>
                )}
                <span
                  className={
                    'badge ' +
                    (statusMeta.tone === 'published'
                      ? 'teal'
                      : statusMeta.tone === 'failed'
                        ? 'rose'
                        : statusMeta.tone === 'cancelled'
                          ? ''
                          : 'blue')
                  }
                >
                  {statusMeta.label}
                </span>
              </div>
            </div>
            <p className="muted text-[13px] my-1.5 orrery-tabular">
              {new Date(
                /Z$|[+-]\d\d:\d\d$/.test(t.created_at) ? t.created_at : t.created_at + 'Z',
              ).toLocaleString('zh-CN')}
            </p>
            {t.error_msg && (
              <p
                className={
                  'text-[13px] break-words whitespace-pre-wrap ' +
                  (isCancelled ? 'text-[var(--muted)]' : 'text-[var(--crimson)]')
                }
              >
                {t.error_msg}
              </p>
            )}
            <div className="row gap-3 mt-1.5 flex-wrap">
              {needsModel && (
                <button
                  type="button"
                  className="btn text-[12.5px]"
                  onClick={() => {
                    onOpenChange(false)
                    onOpenModelSettings()
                  }}
                >
                  <Settings2 size={14} />
                  前往模型设置
                </button>
              )}
              {action && (
                <button
                  type="button"
                  className="link text-[13px]"
                  onClick={() => {
                    onOpenChange(false)
                    go(action[0])
                  }}
                >
                  {action[1]}
                  <ChevronRight size={14} />
                </button>
              )}
            </div>
          </div>
        )
      })}
    </SpatialDrawer>
  )
}

const fallbackUsers: UserOut[] = [
  ['student_a', '林同学', 'GD', '高三'],
  ['student_b', '陈同学', 'ZJ', '高三'],
  ['student_c', '王同学', 'BJ', '高二'],
  ['teacher_1', '张老师', 'ALL', ''],
].map(([id, display_name, province_code, grade]) => ({
  id,
  username: id,
  display_name,
  grade,
  province_code,
  role: id === 'teacher_1' ? 'teacher' : 'student',
}))

export const shortName = (name: string) => name.split(/[（(]/)[0]

const studyPaths = new Set(['/me', '/me/review', '/me/notes', '/me/vault', '/me/classes'])
const legacyStudyTabs: Record<string, string> = {
  graph: '/me',
  flashcards: '/me/review?kind=cards',
  wrong: '/me/review?kind=wrong',
  notes: '/me/notes',
  vault: '/me/vault',
  classes: '/me/classes',
  archive: '/explore',
}

function LegacyRedirect({ to, removeTab = false }: { to: string; removeTab?: boolean }) {
  const { search, hash, state } = useLocation()
  const [pathname, fixed] = to.split('?')
  const params = new URLSearchParams(search)
  if (removeTab) params.delete('tab')
  new URLSearchParams(fixed).forEach((value, key) => params.set(key, value))
  return <Navigate replace state={state} to={{ pathname, search: params.toString(), hash }} />
}

function StudyRoute() {
  const { pathname, search } = useLocation()
  const path = pathname.replace(/\/+$/, '')
  if (!studyPaths.has(path)) return <Navigate replace to="/me" />
  if (path === '/me') {
    const params = new URLSearchParams(search)
    const tab = params.get('tab') ?? ''
    if (Object.hasOwn(legacyStudyTabs, tab)) {
      return <LegacyRedirect to={legacyStudyTabs[tab]} removeTab />
    }
    if (['bank', 'directory', 'resources'].includes(tab) || params.has('note') || params.has('handbook')) {
      return <LegacyRedirect to="/me/notes" />
    }
  }
  return <MyStudyHub />
}

function resolveStudentSpace(pathname: string): StudentSpace {
  if (/^\/exams(\/|$)/.test(pathname)) return 'exams'
  if (/^\/(learn|snap|adaptive)(\/|$)/.test(pathname) || pathname === '/') return 'learn'
  if (/^\/(explore|gallery|subjects|textbooks|provinces|knowledge)(\/|$)/.test(pathname)) return 'explore'
  return 'me'
}

function resolvePageTitle(pathname: string, isTeacher: boolean): string {
  if (pathname.startsWith('/share/')) return '实验标本'
  if (pathname === '/auth') return '登录 / 注册'
  if (pathname === '/textbooks' || pathname.startsWith('/textbooks/')) return 'AI 课本精讲'
  if (isTeacher) {
    const matched = [...teacherNav]
      .reverse()
      .find(([p]) => pathname === p || pathname.startsWith(p + '/'))
    return matched ? matched[1] : '教研总览'
  }
  if (pathname === '/' || pathname === '/learn' || pathname.startsWith('/learn/')) return '学习'
  if (pathname === '/gallery' || pathname === '/explore') return '探索 · 科学展馆'
  if (pathname.startsWith('/subjects/')) return '探索 · 学科实验室'
  if (pathname === '/me') return '知识图谱'
  if (pathname === '/me/review') return '复习'
  if (pathname === '/me/notes') return '讲义与笔记'
  if (pathname === '/me/vault') return '个人资料库'
  if (pathname === '/me/classes') return '我的班级'
  if (pathname === '/textbooks') return 'AI 课本精讲'
  if (pathname === '/provinces') return '全国考情地图'
  if (pathname.startsWith('/exams')) return '专题测验'
  if (pathname === '/snap' || pathname === '/adaptive') return '识题与巩固'
  if (pathname === '/knowledge') return '知识点清单'
  return '学习'
}

function ThemeLampIcon({ isNightLamp }: { isNightLamp: boolean }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={isNightLamp ? 'sun' : 'lamp'}
        initial={{ opacity: 0, rotate: -24, scale: 0.78 }}
        animate={{ opacity: 1, rotate: 0, scale: 1 }}
        exit={{ opacity: 0, rotate: 24, scale: 0.78 }}
        transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
        className="inline-flex items-center justify-center"
      >
        {isNightLamp ? <Sun size={17} strokeWidth={1.8} /> : <LampDesk size={17} strokeWidth={1.8} />}
      </motion.span>
    </AnimatePresence>
  )
}

export default function App({ initialUser }: { initialUser: string }) {
  const [{ id, revision, initialUserData }, setSession] = useState<{
    id: string
    revision: number
    initialUserData?: UserOut
  }>({ id: initialUser, revision: 0 })
  const go = useNavigate()

  function switchUser(user: UserOut, token?: string) {
    if (token) setAuthToken(token)
    else clearAuthToken()
    setStoredUserId(user.id)
    selectUser(user.id)
    setSession((prev) => ({
      id: user.id,
      revision: prev.revision + 1,
      initialUserData: user,
    }))
    go(user.role === 'teacher' ? '/teacher' : '/learn', { replace: true })
  }

  function resetForServerChange() {
    const nextScopedId = getStoredUserId()
    selectUser(nextScopedId)
    setSession((prev) => ({
      id: nextScopedId,
      revision: prev.revision + 1,
      initialUserData: undefined,
    }))
  }

  // Desktop single-exe heartbeat so closing the window cleanly shuts down the local process
  useEffect(() => {
    if (typeof window === 'undefined') return
    const { hostname, port } = window.location
    const isLocalDesktop =
      (hostname === '127.0.0.1' || hostname === 'localhost') &&
      port !== '5173' &&
      port !== '5174'
    if (!isLocalDesktop) return
    let alive = true
    let timer: number | undefined
    async function beat() {
      if (!alive) return
      try {
        const res = await fetch('/api/desktop/beat', { cache: 'no-store' })
        if (!res.ok) return
        if (alive) timer = window.setTimeout(beat, 5000)
      } catch {
        if (alive) timer = window.setTimeout(beat, 10000)
      }
    }
    void beat()
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetch('/api/desktop/beat', { cache: 'no-store' }).catch(() => {})
      }
    }
    const onFocus = () => {
      void fetch('/api/desktop/beat', { cache: 'no-store' }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      if (timer !== undefined) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // Cross-tab auth synchronization for the active server's scoped token key
  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.storageArea && event.storageArea !== window.localStorage) return
      const activeBase = getActiveBaseUrl()
      const activeTokenKey = tokenStorageKey(activeBase)
      if (event.key !== null && event.key !== activeTokenKey) return
      if (event.key !== null && event.oldValue === event.newValue) return

      const nextToken = getAuthToken(activeBase)
      const nextScopedId = nextToken ? getStoredUserId(activeBase) : ''
      selectUser(nextScopedId)
      setSession((prev) => ({
        id: nextScopedId,
        revision: prev.revision + 1,
        initialUserData: undefined,
      }))
      if (!nextToken && !window.location.pathname.startsWith('/share/')) {
        go('/', { replace: true })
      }
      toast.info(
        nextToken
          ? '检测到其他标签页切换了账号，已同步最新登录状态'
          : '检测到其他标签页已退出登录，已同步退出',
      )
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [go])

  return (
    <Session
      key={revision}
      id={id}
      initialUserData={initialUserData}
      switchUser={switchUser}
      onServerChanged={resetForServerChange}
    />
  )
}

function Session({
  id,
  initialUserData,
  switchUser,
  onServerChanged,
}: {
  id: string
  initialUserData?: UserOut
  switchUser: (user: UserOut, token?: string) => void
  onServerChanged: () => void
}) {
  const [user, setUser] = useState<UserOut>(
    () => initialUserData ?? fallbackUsers.find((u) => u.id === id) ?? fallbackUsers[0],
  )
  const [auth, showAuth] = useState(false)
  const [needsLogin, setNeedsLogin] = useState(false)
  const [serverHealth, setServerHealth] = useState<ServerHealthInfo | null>(null)
  const signedIn = !!getAuthToken()
  const [provinces, setProvinces] = useState<ProvinceOut[]>([])
  const [health, setHealth] = useState<'loading' | 'offline' | 'ready' | 'failed'>('loading')
  const [failure, setFailure] = useState('')
  const [attempt, retry] = useState(0)
  const [panel, settings] = useState<'model' | 'province' | 'tasks' | 'server' | null>(null)
  const lessonCommands = useRef<CommandPaletteItem[] | null>(null)
  const paletteOrigin = useRef<HTMLElement | null>(null)
  const [contextCommands, setContextCommands] = useState<CommandPaletteItem[] | null>(null)
  const cmdkOpen = contextCommands !== null
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false)
  const closeAccounts = useCallback(() => {
    setAccountOpen(false)
    setMobileAccountOpen(false)
  }, [])
  const [teacherMobileNav, setTeacherMobileNav] = useState(false)
  const [theme, setTheme] = useState<ThemeWorld>(() =>
    normalizeTheme(document.documentElement.dataset.theme),
  )
  const [readingFont, setReadingFont] = useState<ReadingFontMode>(() => getReadingFont())
  const [recentSessions, setRecentSessions] = useState<
    { id: number; title: string; subject: string }[]
  >([])

  const feedback = useTactileFeedback()
  const { pathname } = useLocation()
  const navigate = useNavigate()

  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    if (tone === 'error') {
      toast.error(message)
    } else {
      toast.success(message)
    }
  }, [])

  const isTeacher = user.role === 'teacher'
  const isNightLamp = theme === 'night-lamp'
  const offline = health === 'offline'
  const allowDemoAuth = serverHealth ? serverHealth.allow_demo_auth === true : false
  const customServerUrl = getActiveBaseUrl()
  const isSharePage = pathname.startsWith('/share/')
  const isExamFocus = !isTeacher && /^\/exams\/take\/[1-9]\d*$/.test(pathname) && !!provinces.length
  const isActiveStudySession = !isTeacher && /^\/learn\/[1-9]\d*$/.test(pathname)
  const isFullBleedStudy =
    !isTeacher && (pathname === '/learn' || pathname.startsWith('/learn/'))
  const focused = isSharePage || isExamFocus

  const activeSpace = resolveStudentSpace(pathname)
  const pageTitle = resolvePageTitle(pathname, isTeacher)
  const prov = provinces.find((p) => p.code === user.province_code)
  const name = shortName(user.display_name)
  const fallback =
    pathname === '/teacher' ? <DashboardSkeleton teacher /> : <Loading />

  const toggleTheme = useCallback(() => {
    feedback.toggle(!isNightLamp)
    setTheme((prev) => (prev === 'paper' ? 'night-lamp' : 'paper'))
  }, [feedback, isNightLamp])

  const toggleReadingFont = useCallback(() => {
    const next: ReadingFontMode = readingFont === 'wenkai' ? 'sans' : 'wenkai'
    feedback.toggle(next === 'wenkai')
    applyReadingFont(next)
    setReadingFont(next)
  }, [feedback, readingFont])

  // Health & user/province boot
  useEffect(() => {
    let live = true
    let timer: number
    async function check(boot: boolean) {
      try {
        const healthRes = await api.get<ServerHealthInfo>('/api/health', { timeout: 5000 })
        if (!live) return
        setServerHealth(healthRes.data)
        if (boot) {
          try {
            const [regionsRes, meRes] = await Promise.allSettled([
              api.get<ProvinceOut[]>('/api/provinces'),
              api.get<UserOut>('/api/auth/me'),
            ])
            if (!live) return
            if (regionsRes.status === 'fulfilled') {
              setProvinces(regionsRes.value.data)
            }
            if (meRes.status === 'fulfilled') {
              setUser(meRes.value.data)
              setNeedsLogin(false)
            } else {
              const err = meRes.reason as { response?: { status?: number } }
              const status = err?.response?.status
              if (status === 401 || status === 404) {
                clearAuthToken()
                setStoredUserId(null)
                selectUser('')
                setNeedsLogin(true)
                setHealth('ready')
                return
              }
              setFailure(errorMessage(meRes.reason))
              setHealth('failed')
              return
            }
          } catch (e) {
            if (live) {
              setFailure(errorMessage(e))
              setHealth('failed')
            }
            return
          }
        }
        setHealth('ready')
        timer = window.setTimeout(() => check(false), 45000)
      } catch {
        if (!live) return
        setHealth('offline')
        timer = window.setTimeout(() => check(boot), 15000)
      }
    }
    void check(true)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [attempt])

  // Sync theme to documentElement + theme-color meta + storage
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'night-lamp' ? '#161513' : '#F6F1E7')
    try {
      localStorage.setItem('study.theme', theme)
    } catch {
      /* ignore */
    }
  }, [theme])

  // Sync page title & close transient menus on navigation
  useEffect(() => {
    document.title = needsLogin && !isSharePage ? 'Orrery · 高中数理化学习助手' : `${pageTitle} · Orrery`
    // Each retained study page restores its own reading position.
    if (!studyPaths.has(pathname.replace(/\/+$/, ''))) window.scrollTo(0, 0)
    setTeacherMobileNav(false)
    closeAccounts()
  }, [pathname, pageTitle, closeAccounts, needsLogin, isSharePage])

  // Load recent study sessions cleanly for CommandPalette & Account history drawer (NOT dumped into rail!)
  useEffect(() => {
    if (isTeacher || health !== 'ready' || needsLogin) return
    let live = true
    api
      .get<{ id: number; title: string; subject: string }[]>('/api/harness/sessions')
      .then((res) => {
        if (live && Array.isArray(res.data)) {
          setRecentSessions(res.data.slice(0, 14))
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [isTeacher, health, pathname, id])

  const openCommands = useCallback(() => {
    if (isExamFocus) return
    paletteOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const commands = [...(lessonCommands.current ?? [])]
    const search = document.querySelector<HTMLInputElement>(
      '[data-study-page]:not([hidden]) input:is([type="search"], [placeholder*="检索"], [placeholder*="搜索"])',
    )
    if (search) {
      commands.push({
        id: 'find-here',
        group: '当前页面',
        label: '在当前栏目查找',
        icon: <Search size={15} />,
        onSelect: () => {
          search.focus()
          search.select()
        },
      })
    }
    if (!isTeacher && !isSharePage) {
      commands.push({
        id: 'open-history',
        group: '当前页面',
        label: '打开最近学习记录',
        icon: <History size={15} />,
        onSelect: () => setHistoryDrawerOpen(true),
      })
    }
    setContextCommands(commands)
    feedback.thunk()
  }, [feedback, isExamFocus, isSharePage, isTeacher])

  const dismissCommands = useCallback(() => {
    setContextCommands(null)
    const origin = paletteOrigin.current
    window.requestAnimationFrame(() => {
      if (origin?.isConnected && document.activeElement === document.body) origin.focus({ preventScroll: true })
    })
  }, [])

  useEffect(() => {
    if (!teacherMobileNav) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setTeacherMobileNav(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [teacherMobileNav])

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      const shortcut = (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k'
      if (!shortcut && !(cmdkOpen && event.key === 'Escape')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (cmdkOpen) dismissCommands()
      else if (!document.querySelector('[aria-modal="true"]')) openCommands()
    }
    window.addEventListener('keydown', handleKey, { capture: true })
    return () => window.removeEventListener('keydown', handleKey, { capture: true })
  }, [cmdkOpen, openCommands, dismissCommands])

  const updateProfile = useCallback((next: UserOut) => {
    setUser(next)
  }, [])

  const reload = () => {
    if (!provinces.length) setHealth('loading')
    retry((a) => a + 1)
  }

  const commandItems = useMemo<CommandPaletteItem[]>(() => {
    const list: CommandPaletteItem[] = []

    if (isTeacher) {
      for (const [path, label, Icon] of teacherNav) {
        list.push({
          id: `teacher-nav-${path}`,
          group: '教研页面',
          label,
          icon: <Icon size={15} strokeWidth={1.8} />,
          onSelect: () => navigate(path),
        })
      }
    } else {
      list.push(
        {
          id: 'new-inquiry',
          group: '快捷操作',
          label: '开始新提问',
          description: '直接打字、贴图或手绘草图提问',
          icon: <Plus size={15} strokeWidth={1.9} />,
          keywords: ['new', 'ask', 'study', 'xinjian', '新建', '提问', '探究'],
          onSelect: () => navigate('/learn'),
        },
        {
          id: 'space-learn',
          group: '主要页面',
          label: '学习',
          description: '分步讲解、识图答疑与互动演示',
          icon: <BookOpenText size={15} strokeWidth={1.8} />,
          keywords: ['learn', 'study', 'xuexi', '学习', '提问'],
          onSelect: () => navigate('/learn'),
        },
        {
          id: 'space-explore',
          group: '主要页面',
          label: '探索 · 科学展馆',
          description: '浏览数理化互动演示与公开作品',
          icon: <Compass size={15} strokeWidth={1.8} />,
          keywords: ['explore', 'gallery', 'tansuo', 'zhanguan', '探索', '展馆', '作品'],
          onSelect: () => navigate('/explore'),
        },
        {
          id: 'mod-graph',
          group: '主要页面',
          label: '我的 · 知识图谱',
          description: '查看知识点关联与掌握情况',
          icon: <Orbit size={15} strokeWidth={1.8} />,
          keywords: ['me', '我的', 'graph', 'constellation', 'xingtu', 'tupu', '星图', '图谱'],
          onSelect: () => navigate('/me'),
        },
        {
          id: 'mod-flashcards',
          group: '学习工具',
          label: '今日闪卡',
          description: '基于间隔记忆巩固关键定理与模型',
          icon: <Layers size={15} strokeWidth={1.8} />,
          keywords: ['flashcards', 'review', 'shanka', '闪卡', '复习'],
          onSelect: () => navigate('/me/review?kind=cards'),
        },
        {
          id: 'mod-wrong',
          group: '学习工具',
          label: '再做一次错题',
          description: '错因归纳与举一反三变式巩固',
          icon: <BookMarked size={15} strokeWidth={1.8} />,
          keywords: ['wrong', 'mistake', 'cuoti', '错题'],
          onSelect: () => navigate('/me/review?kind=wrong'),
        },
        {
          id: 'mod-notes',
          group: '学习工具',
          label: '我的笔记',
          description: '整理专题讲义与数学推导笔记',
          icon: <NotebookPen size={15} strokeWidth={1.8} />,
          keywords: ['notes', 'biji', '笔记', '讲义'],
          onSelect: () => navigate('/me/notes'),
        },
        {
          id: 'mod-vault',
          group: '学习工具',
          label: '个人资料库与 AI 记忆',
          description: '检索私有资料片段、编辑 AI 记忆并导出备份',
          icon: <Database size={15} strokeWidth={1.8} />,
          keywords: ['vault', 'memory', 'backup', 'ziliaoku', 'jiyi', '资料库', '知识库', '记忆', '备份', '离线'],
          onSelect: () => navigate('/me/vault'),
        },
        {
          id: 'mod-textbooks',
          group: '学习工具',
          label: '选课本与章节',
          description: '按教材章节结构化展开学习',
          icon: <LibraryBig size={15} strokeWidth={1.8} />,
          keywords: ['textbooks', 'keben', '课本', '教材'],
          onSelect: () => navigate('/textbooks'),
        },
        {
          id: 'mod-exams',
          group: '学习工具',
          label: '专题测验',
          description: '限时自测与简答题逐点批阅',
          icon: <FileCheck2 size={15} strokeWidth={1.8} />,
          keywords: ['exams', 'quiz', 'zhenti', '真题', '测验'],
          onSelect: () => navigate('/exams'),
        },
        {
          id: 'mod-snap',
          group: '学习工具',
          label: '拍照识题与巩固',
          description: '上传题目截图或自适应变式练习',
          icon: <ScanLine size={15} strokeWidth={1.8} />,
          keywords: ['snap', 'adaptive', 'shiti', '识题', '刷题'],
          onSelect: () => navigate('/snap'),
        },
        {
          id: 'mod-classes',
          group: '学习工具',
          label: '我的班级',
          description: '查看老师布置的练习与讲义',
          icon: <Users size={15} strokeWidth={1.8} />,
          keywords: ['classes', 'banji', '班级'],
          onSelect: () => navigate('/me/classes'),
        },
        {
          id: 'mod-provinces',
          group: '学习工具',
          label: '全国 31 省考情地图',
          description: '对比新课标卷与地方考区命题结构',
          icon: <Map size={15} strokeWidth={1.8} />,
          keywords: ['provinces', 'kaoqing', '考情', '考区'],
          onSelect: () => navigate('/provinces'),
        },
        {
          id: 'mod-labs',
          group: '学习工具',
          label: '数理化交互实验室',
          description: '直达物理、数学与化学独立演示工坊',
          icon: <FlaskConical size={15} strokeWidth={1.8} />,
          keywords: ['labs', 'physics', 'math', 'chemistry', 'shiyan', '实验', '仿真'],
          onSelect: () => navigate('/subjects/physics'),
        },
      )

      const meaningfulSessions = recentSessions
        .filter((s) => s.title && s.title.trim().length > 1)
        .slice(0, 5)
      for (const s of meaningfulSessions) {
        list.push({
          id: `session-${s.id}`,
          group: '最近学习记录',
          label: s.title,
          badge: subjectCn[s.subject] || s.subject,
          icon: <MessageSquare size={14} strokeWidth={1.8} />,
          keywords: ['session', 'history', 'lishi', s.subject, s.title],
          onSelect: () => navigate(`/learn/${s.id}`),
        })
      }
    }

    list.push(
      {
        id: 'env-theme',
        group: '外观与设置',
        label: isNightLamp ? '切换到浅色纸张' : '切换到深色护眼',
        description: isNightLamp
          ? '浅色暖纸底色，适合白天阅读'
          : '深色暖灯护眼配色，适合夜间学习',
        icon: isNightLamp ? <Sun size={15} strokeWidth={1.8} /> : <LampDesk size={15} strokeWidth={1.8} />,
        badge: isNightLamp ? '深色' : '浅色',
        keywords: ['theme', 'paper', 'night', 'lamp', 'dark', 'light', '台灯', '浅色', '深色', '纸张', '主题'],
        onSelect: toggleTheme,
      },
      {
        id: 'env-font',
        group: '外观与设置',
        label: readingFont === 'wenkai' ? '阅读字体：切换为清晰黑体' : '阅读字体：切换为书卷文楷',
        description: '切换长讲解与笔记正文的阅读字体',
        icon: <Type size={15} strokeWidth={1.8} />,
        badge: readingFont === 'wenkai' ? '书卷文楷' : '清晰黑体',
        keywords: ['font', 'wenkai', 'sans', 'ziti', '字体', '黑体', '文楷', '楷体'],
        onSelect: toggleReadingFont,
      },
      {
        id: 'env-sound',
        group: '外观与设置',
        label: feedback.enabled ? '关闭按键音效' : '开启按键音效',
        description: '按键和滑块的轻触音效反馈',
        icon: feedback.enabled ? <Volume2 size={15} strokeWidth={1.8} /> : <VolumeX size={15} strokeWidth={1.8} />,
        badge: feedback.enabled ? '已开启' : '静音',
        keywords: ['sound', 'audio', 'tactile', 'mute', '音效', '声音', '触感'],
        onSelect: () => feedback.toggleEnabled(),
      },
      {
        id: 'env-model',
        group: '外观与设置',
        label: '模型与接口设置',
        description: '配置大模型服务商、订阅或本地模型',
        icon: <Bot size={15} strokeWidth={1.8} />,
        keywords: ['model', 'llm', 'api', 'moxing', '模型', '设置'],
        onSelect: () => settings('model'),
      },
      {
        id: 'env-province',
        group: '外观与设置',
        label: isTeacher ? '切换教研考区' : '设置考区与年级',
        description: `当前：${shortName(prov?.name || '未设置')}${!isTeacher && user.grade ? ' · ' + user.grade : ''}`,
        icon: <MapPin size={15} strokeWidth={1.8} />,
        keywords: ['province', 'grade', 'kaoqu', '考区', '年级'],
        onSelect: () => settings('province'),
      },
      {
        id: 'env-server',
        group: '外观与设置',
        label: '服务器与数据模式（便携 / 云端切换）',
        description: customServerUrl
          ? `远程服务器：${customServerUrl}`
          : serverHealth?.mode === 'production'
            ? '当前：云端在线版'
            : '当前：本机离线模式（OrreryData）',
        icon: <Server size={15} strokeWidth={1.8} />,
        badge: serverHealth?.mode === 'production' || customServerUrl ? '云端' : '便携',
        keywords: ['server', 'cloud', 'portable', 'fuwuqi', '服务器', '云端', '便携', '安装', '密码'],
        onSelect: () => settings('server'),
      },
      {
        id: 'env-copilot',
        group: '外观与设置',
        label: '打开 AI 导师',
        description: '随时针对当前页面内容提问答疑',
        icon: <Sparkles size={15} strokeWidth={1.8} />,
        keywords: ['copilot', 'ai', 'daoshi', 'zhujiao', '导师', '助教'],
        onSelect: () => askCopilot(),
      },
    )

    return list
  }, [
    customServerUrl,
    feedback,
    isNightLamp,
    isTeacher,
    navigate,
    prov?.name,
    readingFont,
    recentSessions,
    serverHealth?.mode,
    toggleReadingFont,
    toggleTheme,
    user.grade,
  ])

  const accountPopoverBody = (
    <div>
      <div className="orrery-account-pop__head">
        <span style={accountInk} className="avatar shrink-0">{name[0]}</span>
        <div className="min-w-0 flex-1">
          <div className="orrery-account-pop__name truncate">{name}</div>
          <div className="orrery-account-pop__meta truncate">
            {isTeacher
              ? `教师端 · ${shortName(prov?.name || '全国')}`
              : `${shortName(prov?.name || '未设考区')}${user.grade ? ' · ' + user.grade : ''}`}
          </div>
        </div>
      </div>

      {!isTeacher && (
        <button
          type="button"
          className="orrery-account-pop__item"
          onClick={() => {
            closeAccounts()
            setHistoryDrawerOpen(true)
          }}
        >
          <History size={15} />
          <span className="flex-1">最近学习记录</span>
          {recentSessions.length > 0 && (
            <span className="text-[13px] text-[var(--muted)] orrery-tabular">
              {recentSessions.length}
            </span>
          )}
        </button>
      )}

      <button
        type="button"
        className="orrery-account-pop__item"
        onClick={toggleReadingFont}
      >
        <Type size={15} />
        <span className="flex-1">阅读字体</span>
        <span className="text-caption text-[var(--muted)]">
          {readingFont === 'wenkai' ? '书卷文楷' : '清晰黑体'}
        </span>
      </button>

      <button
        type="button"
        className="orrery-account-pop__item"
        onClick={() => {
          closeAccounts()
          settings('province')
        }}
      >
        <MapPin size={15} />
        <span>{isTeacher ? '切换教研考区' : '考区与年级设置'}</span>
      </button>

      <button
        type="button"
        className="orrery-account-pop__item"
        onClick={() => {
          closeAccounts()
          settings('model')
        }}
      >
        <Bot size={15} />
        <span>模型与接口设置</span>
      </button>

      <button
        type="button"
        className="orrery-account-pop__item"
        onClick={() => {
          closeAccounts()
          settings('server')
        }}
      >
        <Server size={15} />
        <span className="flex-1">服务器与数据模式</span>
        <span className="text-[13px] text-[var(--muted)]">
          {serverHealth?.mode === 'production' || customServerUrl ? '云端' : '便携'}
        </span>
      </button>

      <button
        type="button"
        className="orrery-account-pop__item"
        onClick={() => {
          closeAccounts()
          settings('tasks')
        }}
      >
        <ListChecks size={15} />
        <span>后台任务进度</span>
      </button>

      <button
        type="button"
        className="orrery-account-pop__item"
        onClick={() => {
          closeAccounts()
          showAuth(true)
        }}
      >
        <LogIn size={15} />
        <span>{signedIn ? '切换登录账号' : '登录 / 注册账号'}</span>
      </button>

      {signedIn && (
        <button
          type="button"
          className="orrery-account-pop__item"
          onClick={() => {
            closeAccounts()
            const currentToken = getAuthToken()
            const activeBase = getActiveBaseUrl()
            if (currentToken) {
              void fetch(`${activeBase}/api/auth/logout`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${currentToken}` },
                keepalive: true,
              }).catch(() => {})
            } else {
              void api.post('/api/auth/logout').catch(() => {})
            }
            if (!allowDemoAuth) {
              clearAuthToken()
              setStoredUserId(null)
              selectUser('')
              setNeedsLogin(true)
              navigate('/', { replace: true })
              notify('已安全退出登录')
            } else {
              switchUser(fallbackUsers[0])
            }
          }}
        >
          <LogOut size={15} />
          <span>退出登录</span>
        </button>
      )}

      {allowDemoAuth && (
        <>
          <div className="orrery-account-pop__sep" />
          <div className="orrery-account-pop__section">切换身份</div>
          {fallbackUsers.map((u) => (
            <button
              key={u.id}
              type="button"
              aria-current={user.id === u.id || undefined}
              className="orrery-account-pop__item"
              onClick={() => {
                closeAccounts()
                switchUser(u)
              }}
            >
              <span style={accountInk} className="avatar !w-6 !h-6 !text-[13px] shrink-0">{u.display_name[0]}</span>
              <span className="flex-1 truncate text-[13.5px]">
                {shortName(u.display_name)}
                <span className="ml-1.5 text-[13px] text-[var(--muted)]">
                  {u.role === 'teacher' ? '教师端' : u.grade}
                </span>
              </span>
              {user.id === u.id && <Check size={15} className="text-[var(--indigo)] shrink-0" />}
            </button>
          ))}
        </>
      )}
    </div>
  )

  const routesNode = (
    <Suspense fallback={fallback}>
      <Routes key={String(Boolean(provinces.length))}>
        <Route
          path="/auth"
          element={
            <AuthModal
              allowDemoAuth={allowDemoAuth}
              onOpenServerSettings={() => settings('server')}
              onSuccess={switchUser}
              onClose={() => navigate(isTeacher ? '/teacher' : '/learn', { replace: true })}
            />
          }
        />
        <Route path="/share/:slug" element={<ShareArtifactPage />} />
        <Route path="/gallery" element={<LegacyRedirect to="/explore" />} />
        <Route path="/explore" element={<GalleryPage />} />
        <Route path="/subjects/:subject" element={<SubjectHall />} />
        <Route path="/learn" element={<LearnStudio />} />
        <Route path="/learn/:sessionId" element={<LearnStudio commandsRef={lessonCommands} />} />
        <Route path="/textbooks" element={<TextbookStudio />} />
        {isTeacher ? (
          <>
            <Route path="/" element={<Navigate to="/teacher" replace />} />
            <Route path="/teacher" element={<Teacher />} />
            <Route path="/teacher/classes" element={<Classes />} />
            <Route path="/classes" element={<LegacyRedirect to="/teacher/classes" />} />
            <Route path="/teacher/resources" element={<Resources />} />
            <Route path="/teacher/studio" element={<Studio />} />
            <Route path="/teacher/review" element={<Review />} />
            <Route
              path="/teacher/provinces"
              element={<ProvincesHub onProfileSaved={updateProfile} />}
            />
            <Route path="*" element={<Navigate to="/teacher" replace />} />
          </>
        ) : (
          <>
            <Route path="/" element={<Navigate to="/learn" replace />} />
            <Route path="/me/*" element={<StudyRoute />} />
            <Route path="/graph" element={<LegacyRedirect to="/me" />} />
            <Route path="/flashcards" element={<LegacyRedirect to="/me/review?kind=cards" />} />
            <Route path="/wrong" element={<LegacyRedirect to="/me/review?kind=wrong" />} />
            <Route path="/wrong-book" element={<LegacyRedirect to="/me/review?kind=wrong" />} />
            <Route path="/notes" element={<LegacyRedirect to="/me/notes" />} />
            <Route path="/vault" element={<LegacyRedirect to="/me/vault" />} />
            <Route path="/classes" element={<LegacyRedirect to="/me/classes" />} />
            <Route path="/provinces" element={<ProvincesHub onProfileSaved={updateProfile} />} />
            <Route path="/snap" element={<SnapSolve />} />
            <Route path="/adaptive" element={<SnapSolve />} />
            <Route path="/exams" element={<Exams />} />
            <Route path="/exams/take/:quizId" element={<Exams />} />
            <Route path="/exams/review/:submissionId" element={<Exams />} />
            <Route path="/knowledge" element={<Knowledge />} />
            <Route path="*" element={<Navigate to="/learn" replace />} />
          </>
        )}
      </Routes>
    </Suspense>
  )

  const mainBody = (
    <>
      {offline && (
        <div className="offline" role="alert">
          <CloudOff size={17} />
          <span>
            {customServerUrl
              ? `无法连接远程服务器 ${customServerUrl}`
              : '后端服务未连接，请确认服务已启动或切换服务器地址'}
          </span>
          <button type="button" className="btn" onClick={() => settings('server')}>
            <Server size={14} />
            切换服务器
          </button>
          <button type="button" className="btn" onClick={reload}>
            <RefreshCw size={14} />
            重试
          </button>
        </div>
      )}
      {health === 'loading' && !provinces.length && !isSharePage ? (
        <div className="content">{fallback}</div>
      ) : health === 'failed' && !isSharePage ? (
        <div className="content space-y-4">
          <ErrorNotice error={failure} retry={reload} />
          <div className="row gap-2">
            <button type="button" className="btn" onClick={() => settings('server')}>
              <Server size={14} />
              切换服务器地址
            </button>
            {allowDemoAuth ? (
              <button type="button" className="btn" onClick={() => switchUser(fallbackUsers[0])}>
                返回演示账号
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => setNeedsLogin(true)}>
                <LogIn size={14} />
                重新登录
              </button>
            )}
          </div>
        </div>
      ) : needsLogin && !isSharePage ? (
        <div className="content" />
      ) : isFullBleedStudy ? (
        routesNode
      ) : (
        <div className="content">{routesNode}</div>
      )}
    </>
  )

  if (needsLogin && !isSharePage && health === 'ready') {
    return (
      <WorkspaceContext.Provider value={{ user, provinces, navigate, settings, notify, offline }}>
        <WelcomeLanding
          provinces={provinces}
          isNightLamp={isNightLamp}
          onToggleTheme={toggleTheme}
          serverHealth={serverHealth}
          onOpenServerSettings={() => settings('server')}
          onAuthenticated={(nextUser, token, isNewAccount) => {
            setNeedsLogin(false)
            switchUser(nextUser, token)
            notify(
              isNewAccount
                ? `欢迎使用 Orrery，${shortName(nextUser.display_name)}`
                : `欢迎回来，${shortName(nextUser.display_name)}`,
            )
          }}
        />
        <ServerConnectionDrawer
          open={panel === 'server'}
          onOpenChange={(next) => !next && settings(null)}
          health={serverHealth}
          signedIn={signedIn}
          onServerChanged={onServerChanged}
        />
      </WorkspaceContext.Provider>
    )
  }

  return (
    <WorkspaceContext.Provider value={{ user, provinces, navigate, settings, notify, offline }}>
      {isTeacher ? (
        /* ==================== ISOLATED TEACHER WORKSPACE ==================== */
        <div
          key="teacher-shell"
          className={'shell' + (teacherMobileNav ? ' show-nav' : '') + (focused ? ' focus-mode' : '')}
        >
          {!focused && (
            <>
              {teacherMobileNav && (
                <button
                  type="button"
                  className="nav-scrim"
                  aria-label="关闭导航"
                  onClick={() => setTeacherMobileNav(false)}
                />
              )}
              <aside className="sidebar">
                <div className="brand">
                  <BrandMark size={25} className="shrink-0" />
                  <b>Orrery</b>
                  <span className="badge ml-auto text-[13px]">教研端</span>
                  <button
                    type="button"
                    className="icon-btn mobile-only"
                    aria-label="关闭导航"
                    onClick={() => setTeacherMobileNav(false)}
                  >
                    <X size={17} />
                  </button>
                </div>

                <nav aria-label="教师导航">
                  <div className="nav-label">教学与教研</div>
                  {teacherNav.map(([path, label, Icon]) => (
                    <Fragment key={path}>
                      <NavLink
                        to={path}
                        end={path === '/teacher'}
                        title={label}
                        onClick={() => setTeacherMobileNav(false)}
                        className={({ isActive }) => 'side-link' + (isActive ? ' selected' : '')}
                      >
                        <Icon />
                        <span>{label}</span>
                      </NavLink>
                    </Fragment>
                  ))}
                </nav>

                <div className="sidebar-foot space-y-1">
                  <button
                    type="button"
                    className="side-link"
                    onClick={() => {
                      setTeacherMobileNav(false)
                      settings('tasks')
                    }}
                  >
                    <ListChecks />
                    <span>任务中心</span>
                  </button>
                  <button
                    type="button"
                    className="side-link"
                    onClick={() => {
                      setTeacherMobileNav(false)
                      settings('server')
                    }}
                  >
                    <Server />
                    <span>服务器与数据</span>
                  </button>
                  <button
                    type="button"
                    className="side-link"
                    onClick={() => {
                      setTeacherMobileNav(false)
                      settings('model')
                    }}
                  >
                    <Bot />
                    <span>模型设置</span>
                  </button>
                </div>
              </aside>
            </>
          )}

          <div className="shell-body">
            {!focused && (
              <header className="topbar">
                <button
                  type="button"
                  className="icon-btn mobile-only"
                  aria-label="展开导航"
                  onClick={() => setTeacherMobileNav(true)}
                >
                  <Menu size={18} />
                </button>
                <div className="crumb">
                  <School size={16} />
                  <span>教师教研工作台</span>
                  <ChevronRight size={14} />
                </div>
                <strong className="font-serif text-[15px]">{pageTitle}</strong>

                <div className="top-actions">
                  <button
                    type="button"
                    className="top-btn"
                    onClick={() => askCopilot()}
                    title="旁侧 AI 导师"
                    aria-label="打开旁侧 AI 导师"
                  >
                    <Sparkles size={15} className="text-[var(--vermilion)]" />
                    <span className="hidden sm:inline text-[13px] font-medium text-[var(--ink)]">AI 导师</span>
                  </button>
                  <button
                    type="button"
                    className="top-btn"
                    onClick={openCommands}
                    title={'指令面板 (' + commandShortcut + ')'}
                  >
                    <CommandIcon size={15} />
                    <span className="hidden sm:inline text-[13px] text-[var(--muted)]">{commandShortcut}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={toggleTheme}
                    aria-label={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
                    title={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
                  >
                    <ThemeLampIcon isNightLamp={isNightLamp} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => feedback.toggleEnabled()}
                    aria-label={feedback.enabled ? '关闭触感音效' : '开启触感音效'}
                    title={feedback.enabled ? '关闭触感音效' : '开启触感音效'}
                  >
                    {feedback.enabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  </button>
                  <div className="account">
                    <OriginPopover
                      open={accountOpen}
                      onOpenChange={setAccountOpen}
                      side="bottom"
                      align="end"
                      sideOffset={8}
                      contentClassName="orrery-account-pop"
                      ariaLabel="教师账户与切换"
                      trigger={
                        <button type="button" className="top-btn" aria-label="账户与身份切换">
                          <span style={accountInk} className="avatar">{name[0]}</span>
                          <span className="hidden sm:inline text-[13px] font-medium text-[var(--ink)]">
                            {name}
                          </span>
                        </button>
                      }
                    >
                      {accountPopoverBody}
                    </OriginPopover>
                  </div>
                </div>
              </header>
            )}

            <main className="orrery-main">{mainBody}</main>
          </div>
        </div>
      ) : (
        /* ==================== STUDENT 3-SPACE ARCHIVAL SHELL ==================== */
        <div
          key="student-shell"
          className={
            'orrery-shell' +
            (focused ? ' is-focused' : '') +
            (!focused && !isActiveStudySession ? ' has-mobile-bar' : '')
          }
        >
          {!focused && (
            <>
              {/* Desktop (≥768px) 56px Slim Left Rail */}
              <aside className="orrery-rail" aria-label="主导航">
                <div className="orrery-rail__top">
                  <motion.button
                    type="button"
                    className="orrery-rail__brand"
                    title="Orrery · 学习"
                    aria-label="Orrery 学习"
                    whileTap={TAP_PRESS}
                    transition={SPRING_TACTILE}
                    onClick={() => {
                      feedback.click()
                      navigate('/learn')
                    }}
                  >
                    <BrandMark size={26} />
                  </motion.button>

                  <motion.button
                    type="button"
                    className="orrery-rail__new"
                    title="新建提问"
                    aria-label="新建提问"
                    whileTap={TAP_PRESS}
                    transition={SPRING_TACTILE}
                    onClick={() => {
                      feedback.click()
                      navigate('/learn')
                    }}
                  >
                    <Plus size={16} strokeWidth={2.1} />
                  </motion.button>
                </div>

                <nav className="orrery-rail__nav" aria-label="主导航栏目">
                  <FolioTabs
                    items={studentSpaces}
                    value={activeSpace}
                    onChange={(nextSpace) => navigate(spacePathMap[nextSpace])}
                    variant="rail"
                    accent="vermilion"
                    layoutId="orrery-student-rail"
                    ariaLabel="学习、测验、探索、我的"
                  />
                </nav>

                <div className="orrery-rail__util">
                  <button
                    type="button"
                    className="orrery-rail__btn"
                    title="旁侧 AI 导师"
                    aria-label="打开旁侧 AI 导师"
                    onClick={() => {
                      feedback.click()
                      askCopilot()
                    }}
                  >
                    <Sparkles size={16} strokeWidth={1.85} className="text-[var(--vermilion)]" />
                  </button>

                  <button
                    type="button"
                    className="orrery-rail__btn"
                    title={'快捷指令 (' + commandShortcut + ')'}
                    aria-label="打开快捷指令"
                    onClick={openCommands}
                  >
                    <CommandIcon size={16} strokeWidth={1.8} />
                  </button>

                  <button
                    type="button"
                    className="orrery-rail__btn"
                    data-active={isNightLamp ? 'true' : undefined}
                    title={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
                    aria-label={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
                    aria-pressed={isNightLamp}
                    onClick={toggleTheme}
                  >
                    <ThemeLampIcon isNightLamp={isNightLamp} />
                  </button>

                  <button
                    type="button"
                    className="orrery-rail__btn"
                    style={{
                      color: feedback.enabled ? 'color-mix(in srgb, var(--brass) 70%, var(--ink))' : 'var(--ink-2)',
                      background: feedback.enabled ? 'var(--brass-soft)' : undefined,
                    }}
                    title={feedback.enabled ? '关闭按键音效' : '开启按键音效'}
                    aria-label={feedback.enabled ? '关闭按键音效' : '开启按键音效'}
                    aria-pressed={feedback.enabled}
                    onClick={() => feedback.toggleEnabled()}
                  >
                    {feedback.enabled ? (
                      <Volume2 size={16} strokeWidth={1.8} />
                    ) : (
                      <VolumeX size={16} strokeWidth={1.8} />
                    )}
                  </button>

                  <OriginPopover
                    open={accountOpen}
                    onOpenChange={setAccountOpen}
                    side="right"
                    align="end"
                    sideOffset={12}
                    contentClassName="orrery-account-pop"
                    ariaLabel="个人账户与设置"
                    trigger={
                      <button
                        type="button"
                        className="orrery-rail__avatar-btn"
                        style={accountInk}
                        title={`${name} · 账户与设置`}
                        aria-label="账户与设置"
                      >
                        {name[0]}
                      </button>
                    }
                  >
                    {accountPopoverBody}
                  </OriginPopover>
                </div>
              </aside>

              {/* Mobile (<768px) Compact Top Header */}
              {!isActiveStudySession && (
                <header className="orrery-mobile-header">
                  <button
                    type="button"
                    className="orrery-mobile-brand"
                    onClick={() => navigate('/learn')}
                  >
                    <BrandMark size={22} />
                    <span>Orrery</span>
                  </button>

                  <div className="orrery-mobile-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="打开指令面板"
                      onClick={openCommands}
                    >
                      <CommandIcon size={17} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
                      onClick={toggleTheme}
                    >
                      <ThemeLampIcon isNightLamp={isNightLamp} />
                    </button>
                    <OriginPopover
                      open={mobileAccountOpen}
                      onOpenChange={setMobileAccountOpen}
                      side="bottom"
                      align="end"
                      sideOffset={8}
                      contentClassName="orrery-account-pop"
                      ariaLabel="个人账户与设置"
                      trigger={
                        <button
                          type="button"
                          className="orrery-rail__avatar-btn !mt-0 !w-8 !h-8 !text-[13px]"
                          style={accountInk}
                          aria-label="账户与设置"
                        >
                          {name[0]}
                        </button>
                      }
                    >
                      {accountPopoverBody}
                    </OriginPopover>
                  </div>
                </header>
              )}

              {/* Mobile (<768px) Sleek Bottom 3-Tab Archival Bar */}
              {!isActiveStudySession && (
                <nav className="orrery-mobile-bar" aria-label="移动主导航">
                  <FolioTabs
                    items={studentSpaces}
                    value={activeSpace}
                    onChange={(nextSpace) => navigate(spacePathMap[nextSpace])}
                    variant="underline"
                    accent="vermilion"
                    size="sm"
                    layoutId="orrery-mobile-tabs"
                    ariaLabel="学习、测验、探索、我的"
                  />
                </nav>
              )}
            </>
          )}

          <main className={'orrery-main' + (isFullBleedStudy ? ' orrery-main--bleed' : '')}>
            {mainBody}
          </main>
        </div>
      )}

      {/* Global Command Palette (⌘K) */}
      <CommandPalette
        key={cmdkOpen ? 'open' : 'closed'}
        open={cmdkOpen}
        onOpenChange={(open) => open ? openCommands() : dismissCommands()}
        enableShortcut={false}
        includeDefaults={false}
        items={contextCommands ? [...contextCommands, ...commandItems] : commandItems}
        theme={theme}
        placeholder="搜索页面、资料、最近记录、字体或设置…"
      />

      {/* Clean On-Demand Recent Study Sessions Drawer */}
      {!isTeacher && (
        <SpatialDrawer
          open={historyDrawerOpen}
          onOpenChange={setHistoryDrawerOpen}
          direction="left"
          title="最近学习记录"
        >
          {recentSessions.length === 0 ? (
            <Empty title="还没有学习记录" description="提问后，历史记录会自动保存在这里。" />
          ) : (
            <div className="orrery-session-list">
              {recentSessions.map((s) => {
                const isActive = pathname === `/learn/${s.id}`
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={'orrery-session-row' + (isActive ? ' is-active' : '')}
                    onClick={() => {
                      feedback.click()
                      setHistoryDrawerOpen(false)
                      navigate(`/learn/${s.id}`)
                    }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BookOpen size={14} className="text-[var(--muted)] shrink-0" />
                      <span className="truncate text-[14px]">
                        <MathText text={s.title} />
                      </span>
                    </div>
                    <span className="badge shrink-0">{subjectCn[s.subject] || s.subject}</span>
                  </button>
                )
              })}
            </div>
          )}
        </SpatialDrawer>
      )}

      {(auth || (needsLogin && !isSharePage)) && pathname !== '/auth' && (
        <AuthModal
          allowDemoAuth={allowDemoAuth}
          required={needsLogin && !allowDemoAuth}
          onOpenServerSettings={() => {
            showAuth(false)
            settings('server')
          }}
          onClose={() => showAuth(false)}
          onSuccess={(nextUser, token) => {
            setNeedsLogin(false)
            showAuth(false)
            switchUser(nextUser, token)
          }}
        />
      )}
      <CopilotDrawer page={pageTitle} />
      {panel === 'model' && <ModelSettings onClose={() => settings(null)} />}
      {panel === 'province' && (
        <ProvinceSettings
          onClose={() => settings(null)}
          onSaved={(next) => {
            updateProfile(next)
            settings(null)
            notify(isTeacher ? '已更新教研考区' : '已更新考区与年级')
          }}
        />
      )}
      <TasksDrawer
        open={panel === 'tasks'}
        onOpenChange={(next) => !next && settings(null)}
        onOpenModelSettings={() => settings('model')}
      />
      <ServerConnectionDrawer
        open={panel === 'server'}
        onOpenChange={(next) => !next && settings(null)}
        health={serverHealth}
        signedIn={signedIn}
        onServerChanged={onServerChanged}
      />
    </WorkspaceContext.Provider>
  )
}
