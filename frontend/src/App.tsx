import { lazy, Suspense, useCallback, useEffect, useState, useRef } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  BookOpenText,
  BookMarked,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CloudOff,
  Eye,
  FileCheck2,
  Files,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  Map,
  MapPin,
  Menu,
  NotebookPen,
  PanelLeft,
  PenLine,
  RefreshCw,
  School,
  Sun,
  Target,
  X,
  type LucideIcon,
} from 'lucide-react'
import { api, errorMessage, selectUser } from './api'
import { DashboardSkeleton, ErrorNotice, Empty, Loading, Modal, useLoad, WorkspaceContext } from './ui'
import type { AsyncTaskOut, ProvinceOut, UserOut } from './types'
import Dashboard from './student/Dashboard'
import { ModelSettings, ProvinceSettings } from './Settings'

const Exams = lazy(() => import('./student/Exams'))
const Adaptive = lazy(() => import('./student/Adaptive'))
const WrongBook = lazy(() => import('./student/WrongBook'))
const Knowledge = lazy(() => import('./student/Knowledge'))
const Teacher = lazy(() => import('./teacher/Dashboard'))
const Resources = lazy(() => import('./teacher/Resources'))
const Studio = lazy(() => import('./teacher/Studio'))
const Review = lazy(() => import('./teacher/Review'))
const ProvincesHub = lazy(() => import('./ProvincesHub'))

type NavItem = [string, string, LucideIcon]
const student: NavItem[] = [
  ['/', '备考驾驶舱', LayoutDashboard],
  ['/exams', '在线测验', NotebookPen],
  ['/adaptive', '自适应刷题', Target],
  ['/wrong', '错题本', BookMarked],
  ['/knowledge', '知识库与资源', BookOpenText],
  ['/provinces', '全国考情', Map],
]
const teacher: NavItem[] = [
  ['/teacher', '教研总览', LayoutDashboard],
  ['/teacher/resources', '教学资源库', Files],
  ['/teacher/studio', '试卷工坊', PenLine],
  ['/teacher/review', '答卷复核', FileCheck2],
  ['/teacher/provinces', '全国考情', Map],
]
const taskNames: Record<string, string> = {
  generate_quiz: '智能出题',
  generate_guide: 'AI 专题讲义',
  remediate_wrong: '错题巩固',
  grade_short: '简答题评分',
  adaptive_topup: '自适应补题',
}
const taskStates: Record<string, string> = {
  queued: '排队中',
  running: '处理中',
  succeeded: '已完成',
  failed: '失败',
}

function Tasks({ close }: { close: () => void }) {
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<AsyncTaskOut[]>('/api/tasks')).data,
    [],
  )
  const go = useNavigate()
  useEffect(() => {
    if (!data?.some((t) => ['queued', 'running'].includes(t.status))) return
    const id = setTimeout(reload, 5000)
    return () => clearTimeout(id)
  }, [data, reload])
  return (
    <Modal title="任务中心" onClose={close} drawer>
      <div className="row justify-between mb-4">
        <span className="muted">最近的后台任务</span>
        <button className="btn" onClick={reload} disabled={loading}>
          <RefreshCw />
          刷新
        </button>
      </div>
      {loading && !data && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {data?.length === 0 && (
        <Empty title="还没有后台任务" description="生成题目和简答题评分的进度会显示在这里。" />
      )}
      {data?.map((t) => {
        const { submission_id, quiz_id, resource_id } = t.result ?? {}
        let action: [string, string] | undefined
        if (t.task_type === 'adaptive_topup' && t.status === 'succeeded')
          action = ['/adaptive', '前往自适应刷题']
        else if (t.task_type === 'generate_guide' && resource_id)
          action = ['/teacher/resources?preview=' + resource_id, '查看讲义']
        else if (submission_id) action = ['/exams/review/' + submission_id, '查看评分']
        else if (quiz_id && t.task_type === 'generate_quiz')
          action = ['/teacher/studio?quiz=' + quiz_id, '查看试卷']
        else if (quiz_id && t.task_type === 'remediate_wrong')
          action = ['/exams/take/' + quiz_id + '?mode=remediation', '进入巩固测验']
        return (
          <div key={t.task_id} className="border-t border-line py-4">
            <div className="row justify-between">
              <strong>{taskNames[t.task_type] ?? t.task_type}</strong>
              <span
                className={
                  'badge ' + (t.status === 'succeeded' ? 'teal' : t.status === 'failed' ? 'rose' : 'blue')
                }
              >
                {taskStates[t.status]}
              </span>
            </div>
            <p className="muted text-xs my-2">
              {new Date(
                /Z$|[+-]\d\d:\d\d$/.test(t.created_at) ? t.created_at : t.created_at + 'Z',
              ).toLocaleString('zh-CN')}
            </p>
            {t.error_msg && <p className="text-wrong break-words whitespace-pre-wrap">{t.error_msg}</p>}
            {action && (
              <button
                className="link"
                onClick={() => {
                  close()
                  go(action[0])
                }}
              >
                {action[1]}
                <ChevronRight size={15} />
              </button>
            )}
          </div>
        )
      })}
    </Modal>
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

export default function App({ initialUser }: { initialUser: string }) {
  const [id, setId] = useState(initialUser)
  const go = useNavigate()
  function switchUser(user: UserOut) {
    if (user.id === id) return
    selectUser(user.id)
    localStorage.setItem('study.user', user.id)
    setId(user.id)
    go(user.role === 'teacher' ? '/teacher' : '/', { replace: true })
  }
  return <Session key={id} id={id} switchUser={switchUser} />
}

function Session({ id, switchUser }: { id: string; switchUser: (user: UserOut) => void }) {
  const [user, setUser] = useState<UserOut>(() => fallbackUsers.find((u) => u.id === id) ?? fallbackUsers[0])
  const [users, setUsers] = useState(fallbackUsers)
  const [provinces, setProvinces] = useState<ProvinceOut[]>([])
  const [health, setHealth] = useState<'loading' | 'offline' | 'ready' | 'failed'>('loading')
  const [failure, setFailure] = useState('')
  const [attempt, retry] = useState(0)
  const [panel, settings] = useState<'model' | 'province' | 'tasks' | null>(null)
  const [menu, showMenu] = useState(false)
  const [collapsed, collapse] = useState(localStorage.getItem('study.compact') === 'true')
  const [mobile, setMobile] = useState(false)
  const [paper, setPaper] = useState(localStorage.getItem('study.paper') !== 'false')
  const [toast, setToast] = useState<{ message: string; tone: 'ok' | 'error' }>()
  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => setToast({ message, tone }), [])
  const account = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const isTeacher = user.role === 'teacher'
  const offline = health === 'offline'
  const fallback = pathname === '/' || pathname === '/teacher' ? <DashboardSkeleton teacher={isTeacher} /> : <Loading />
  const nav = isTeacher ? teacher : student
  const current =
    [...nav].reverse().find(([path]) => pathname === path || pathname.startsWith(path + '/')) ?? nav[0]
  const prov = provinces.find((p) => p.code === user.province_code)
  const focused = !isTeacher && pathname.startsWith('/exams/take/') && !!provinces.length

  useEffect(() => {
    let live = true
    let timer: number
    async function check(boot: boolean) {
      try {
        await api.get('/api/health', { timeout: 5000 })
        if (!live) return
        if (boot) {
          try {
            const [me, list, regions] = await Promise.all([
              api.get<UserOut>('/api/users/me'),
              api.get<UserOut[]>('/api/users'),
              api.get<ProvinceOut[]>('/api/provinces'),
            ])
            if (!live) return
            setUsers(list.data)
            setUser(me.data)
            setProvinces(regions.data)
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
      clearTimeout(timer)
    }
  }, [attempt])
  useEffect(() => {
    document.documentElement.dataset.canvas = paper ? 'paper' : 'white'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', paper ? '#F7F6F3' : '#FAFAFA')
    localStorage.setItem('study.paper', String(paper))
  }, [paper])
  useEffect(() => {
    document.title = current[1] + ' · 知序学堂'
    window.scrollTo(0, 0)
    setMobile(false)
    showMenu(false)
  }, [pathname, current])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 3200)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    function close(e: PointerEvent) {
      if (!account.current?.contains(e.target as Node)) showMenu(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        showMenu(false)
        setMobile(false)
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  const name = shortName(user.display_name)
  const updateProfile = useCallback(
    (next: UserOut) => {
      setUser(next)
      setUsers((all) => all.map((u) => (u.id === id ? next : u)))
    },
    [id],
  )
  const reload = () => {
    if (!provinces.length) setHealth('loading')
    retry((a) => a + 1)
  }
  return (
    <WorkspaceContext.Provider value={{ user, provinces, navigate, settings, notify, offline }}>
      <div
        className={
          'shell' +
          (collapsed ? ' compact' : '') +
          (mobile ? ' show-nav' : '') +
          (focused ? ' focus-mode' : '')
        }
      >
        {!focused && (
          <>
            {mobile && (
              <button className="nav-scrim" aria-label="关闭导航" onClick={() => setMobile(false)} />
            )}
            <aside className="sidebar">
              <div className="brand">
                <span>
                  <BookOpenText size={23} />
                </span>
                <b>知序学堂</b>
                <button
                  className="icon-btn mobile-only ml-auto"
                  aria-label="关闭导航"
                  onClick={() => setMobile(false)}
                >
                  <X />
                </button>
              </div>
              <nav aria-label="主要导航">
                <div className="nav-label">{isTeacher ? '教学与教研' : '学习空间'}</div>
                {nav.map(([path, label, Icon], i) => (
                  <NavLink
                    key={path}
                    to={path}
                    end={i === 0}
                    title={label}
                    onClick={() => setMobile(false)}
                    className={({ isActive }) => 'side-link' + (isActive ? ' selected' : '')}
                  >
                    <Icon />
                    <span>{label}</span>
                  </NavLink>
                ))}
              </nav>
              <div className="sidebar-foot">
                <button
                  className="side-link"
                  title="任务中心"
                  onClick={() => {
                    setMobile(false)
                    settings('tasks')
                  }}
                >
                  <ListChecks />
                  <span>任务中心</span>
                </button>
                <button
                  className="side-link"
                  title="模型设置"
                  onClick={() => {
                    setMobile(false)
                    settings('model')
                  }}
                >
                  <Bot />
                  <span>模型设置</span>
                </button>
                <hr className="desktop-only my-2 border-line" />
                <button
                  className="fold side-link desktop-only"
                  onClick={() => {
                    localStorage.setItem('study.compact', String(!collapsed))
                    collapse(!collapsed)
                  }}
                  title={collapsed ? '展开侧栏' : '收起侧栏'}
                >
                  <PanelLeft />
                  <span>收起侧栏</span>
                </button>
              </div>
            </aside>
            <header className="topbar">
              <button className="icon-btn mobile-only" aria-label="展开导航" onClick={() => setMobile(true)}>
                <Menu />
              </button>
              <div className="crumb">
                {isTeacher ? <School /> : <GraduationCap />}
                <span>{isTeacher ? '教师教研工作台' : '学生学习中心'}</span>
                <ChevronRight size={14} />
              </div>
              <strong>{current[1]}</strong>
              <div className="top-actions">
                <button
                  className="top-btn region-btn"
                  onClick={() => settings('province')}
                  aria-label={isTeacher ? '切换考区考情' : '切换考区与年级'}
                  title={isTeacher ? '考区考情' : '考区与年级'}
                >
                  <MapPin />
                  <span>
                    {shortName(prov?.name || '考区')}
                    {!isTeacher && user.grade && ' · ' + user.grade}
                  </span>
                  <ChevronDown size={14} />
                </button>
                <button
                  className="top-btn paper-btn"
                  aria-label={paper ? '切换至纯白清爽模式' : '切换至暖纸护眼模式'}
                  title={paper ? '切换至纯白清爽' : '切换至暖纸护眼'}
                  aria-pressed={paper}
                  onClick={() => setPaper((v) => !v)}
                >
                  {paper ? <Eye /> : <Sun />}
                  <span>{paper ? '暖纸护眼' : '纯白清爽'}</span>
                </button>
                <div className="account" ref={account}>
                  <button
                    className="top-btn"
                    aria-expanded={menu}
                    aria-label="切换用户"
                    onClick={() => showMenu(!menu)}
                  >
                    <span className="avatar">{name[0]}</span>
                    <span className="user-name">{name}</span>
                    <ChevronDown size={15} />
                  </button>
                  {menu && (
                    <div className="user-list pop-menu">
                      <p>切换用户</p>
                      {users.map((u) => (
                        <button
                          key={u.id}
                          onClick={() => {
                            showMenu(false)
                            switchUser(u)
                          }}
                        >
                          <span className="avatar">{u.display_name[0]}</span>
                          <span className="flex-1">
                            {shortName(u.display_name)}
                            <small>
                              {u.role === 'teacher'
                                ? '教师'
                                : shortName(
                                    provinces.find((p) => p.code === u.province_code)?.name ||
                                      u.province_code,
                                  ) + (u.grade ? ' · ' + u.grade : '')}
                            </small>
                          </span>
                          {user.id === u.id && <Check size={16} className="text-brand" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </header>
          </>
        )}
        <main className="content">
          {offline && (
            <div className="offline" role="alert">
              <CloudOff size={18} />
              <span>后端服务未连接，请确认 uvicorn 已在 8000 端口启动</span>
              <button className="btn" onClick={reload}>
                <RefreshCw />
                重试
              </button>
            </div>
          )}
          {health === 'loading' && !provinces.length ? (
            fallback
          ) : health === 'failed' ? (
            <ErrorNotice error={failure} retry={reload} />
          ) : (
            <Suspense fallback={fallback}>
              <Routes key={String(Boolean(provinces.length))}>
                {isTeacher ? (
                  <>
                    <Route path="/teacher" element={<Teacher />} />
                    <Route path="/teacher/resources" element={<Resources />} />
                    <Route path="/teacher/studio" element={<Studio />} />
                    <Route path="/teacher/review" element={<Review />} />
                    <Route path="/teacher/provinces" element={<ProvincesHub onProfileSaved={updateProfile} />} />
                  </>
                ) : (
                  <>
                    <Route path="/" element={<Dashboard offline={offline || !provinces.length} />} />
                    <Route path="/exams" element={<Exams />} />
                    <Route path="/exams/take/:quizId" element={<Exams />} />
                    <Route path="/exams/review/:submissionId" element={<Exams />} />
                    <Route path="/adaptive" element={<Adaptive />} />
                    <Route path="/wrong" element={<WrongBook />} />
                    <Route path="/knowledge" element={<Knowledge />} />
                    <Route path="/provinces" element={<ProvincesHub onProfileSaved={updateProfile} />} />
                  </>
                )}
                <Route path="*" element={<Navigate to={nav[0][0]} replace />} />
              </Routes>
            </Suspense>
          )}
        </main>
        {panel === 'model' && <ModelSettings onClose={() => settings(null)} />}
        {panel === 'province' && (
          <ProvinceSettings
            onClose={() => settings(null)}
            onSaved={(next) => {
              updateProfile(next)
              settings(null)
              notify(isTeacher ? '已更新考区' : '已更新考区与年级')
            }}
          />
        )}
        {panel === 'tasks' && <Tasks close={() => settings(null)} />}
        {toast && (
          <div role={toast.tone === 'error' ? 'alert' : 'status'} className="toast">
            {toast.tone === 'error' ? <CircleAlert size={17} className="text-rose-300" /> : <CheckCircle2 size={17} className="text-emerald-300" />}
            <span className="whitespace-pre-wrap">{toast.message}</span>
          </div>
        )}
      </div>
    </WorkspaceContext.Provider>
  )
}
