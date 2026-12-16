import { Fragment, lazy, Suspense, useCallback, useEffect, useState, useRef } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  BookOpenText,
  FlaskConical,
  Users,
  LibraryBig,
  LogIn,
  BookMarked,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CloudOff,
  Compass,
  Eye,
  MoonStar,
  Orbit,
  ScanLine,
  Sparkles,
  FileCheck2,
  Files,
  GraduationCap,
  Layers,
  LayoutDashboard,
  ListChecks,
  Map,
  MapPin,
  Menu,
  MessageSquare,
  NotebookPen,
  PanelLeft,
  PenLine,
  Plus,
  RefreshCw,
  School,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react'
import { api, errorMessage, selectUser } from './api'
import { DashboardSkeleton, ErrorNotice, Empty, Loading, MathText, Modal, useLoad, WorkspaceContext } from './ui'
import type { AsyncTaskOut, ProvinceOut, UserOut } from './types'
import CopilotDrawer, { askCopilot } from './CopilotDrawer'
import AuthModal from './AuthModal'
import BrandMark from './BrandMark'
import { ModelSettings, ProvinceSettings } from './Settings'

const Dashboard = lazy(() => import('./student/Dashboard'))
const SubjectHall = lazy(() => import('./subjects/SubjectHall'))
const TextbookStudio = lazy(() => import('./TextbookStudio'))
const LearnStudio = lazy(() => import('./student/LearnStudio'))
const ShareArtifactPage = lazy(() => import('./ShareArtifactPage'))
const GalleryPage = lazy(() => import('./GalleryPage'))
const Classes = lazy(() => import('./Classes'))

const Exams = lazy(() => import('./student/Exams'))
const KnowledgeGraph = lazy(() => import('./student/KnowledgeGraph'))
const SnapSolve = lazy(() => import('./student/SnapSolve'))
const NotesStudio = lazy(() => import('./student/NotesStudio'))
const FlashcardsDeck = lazy(() => import('./student/FlashcardsDeck'))
const themes = [
  ['paper', '暖纸白', Eye, '#FAF9F5'],
  ['aurora', '暖炭黑', MoonStar, '#262624'],
  ['light', '纯白', Sun, '#FCFBF9'],
] as const
const WrongBook = lazy(() => import('./student/WrongBook'))
const Knowledge = lazy(() => import('./student/Knowledge'))
const Teacher = lazy(() => import('./teacher/Dashboard'))
const Resources = lazy(() => import('./teacher/Resources'))
const Studio = lazy(() => import('./teacher/Studio'))
const Review = lazy(() => import('./teacher/Review'))
const ProvincesHub = lazy(() => import('./ProvincesHub'))

type NavItem = [string, string, LucideIcon]
const textbookItem: NavItem = ['/textbooks', 'AI 课本精讲', LibraryBig]
const learnItem: NavItem = ['/learn', '沉浸讲堂', Sparkles]
const student: NavItem[] = [
  ['/graph', '个人星图', Orbit],
  ['/learn', '沉浸讲堂', Sparkles],
  ['/gallery', '作品广场', Compass],
  ['/flashcards', '每日复习卡', Layers],
  ['/subjects/physics', '仿真工坊', FlaskConical],
  ['/snap', '练习巩固', ScanLine],
  ['/', '我的学习', LayoutDashboard],
]
const teacher: NavItem[] = [
  ['/teacher', '教研总览', LayoutDashboard],
  ['/teacher/classes', '班级管理', Users],
  ['/gallery', '作品广场', Compass],
  ['/teacher/resources', 'AI 课本与资源', Files],
  ['/teacher/studio', '试卷工坊', PenLine],
  ['/teacher/review', '答卷复核', FileCheck2],
  ['/teacher/provinces', '全国考情地图', Map],
  ['/subjects/math', '三科演示实验室', FlaskConical],
]
const authItem: NavItem = ['/auth', '登录 / 注册', LogIn]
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
  const [{ id, revision }, setSession] = useState({ id: initialUser, revision: 0 })
  const go = useNavigate()
  function switchUser(user: UserOut, token?: string) {
    if (token) localStorage.setItem('study.token', token)
    else localStorage.removeItem('study.token')
    selectUser(user.id)
    localStorage.setItem('study.user', user.id)
    setSession({ id: user.id, revision: revision + 1 })
    go(user.role === 'teacher' ? '/teacher' : '/', { replace: true })
  }
  return <Session key={revision} id={id} switchUser={switchUser} />
}

function Session({ id, switchUser }: { id: string; switchUser: (user: UserOut, token?: string) => void }) {
  const [user, setUser] = useState<UserOut>(() => fallbackUsers.find((u) => u.id === id) ?? fallbackUsers[0])
  const [auth, showAuth] = useState(false)
  const signedIn = !!localStorage.getItem('study.token')
  const [provinces, setProvinces] = useState<ProvinceOut[]>([])
  const [health, setHealth] = useState<'loading' | 'offline' | 'ready' | 'failed'>('loading')
  const [failure, setFailure] = useState('')
  const [attempt, retry] = useState(0)
  const [panel, settings] = useState<'model' | 'province' | 'tasks' | null>(null)
  const [menu, showMenu] = useState(false)
  const [collapsed, collapse] = useState(localStorage.getItem('study.compact') === 'true')
  const [mobile, setMobile] = useState(false)
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || 'paper')
  const [recentSessions, setRecentSessions] = useState<{ id: number; title: string; subject: string }[]>([])
  const [toast, setToast] = useState<{ message: string; tone: 'ok' | 'error' }>()
  const notify = useCallback(
    (message: string, tone: 'ok' | 'error' = 'ok') => setToast({ message, tone }),
    [],
  )
  const account = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const isTeacher = user.role === 'teacher'
  const offline = health === 'offline'
  const fallback =
    pathname === '/' || pathname === '/teacher' ? <DashboardSkeleton teacher={isTeacher} /> : <Loading />
  const nav = isTeacher ? teacher : student
  const activePath =
    pathname.startsWith('/subjects/')
      ? '/subjects/physics'
      : pathname === '/learn' || pathname.startsWith('/learn/') || pathname.startsWith('/textbooks')
        ? '/learn'
        : pathname === '/adaptive' || pathname.startsWith('/exams') || pathname === '/wrong'
          ? '/snap'
          : pathname === '/provinces'
            ? '/graph'
            : pathname === '/notes' || pathname === '/knowledge' || pathname === '/classes'
              ? '/'
              : pathname
  const current =
    [...nav, learnItem, textbookItem, authItem]
      .reverse()
      .find(([path]) => activePath === path || activePath.startsWith(path + '/')) ?? nav[0]
  const prov = provinces.find((p) => p.code === user.province_code)
  const isSharePage = pathname.startsWith('/share/')
  const focused =
    isSharePage ||
    (!isTeacher &&
      (/^\/exams\/take\/[1-9]\d*$/.test(pathname) || /^\/learn\/[1-9]\d*$/.test(pathname)) &&
      !!provinces.length)

  useEffect(() => {
    let live = true
    let timer: number
    async function check(boot: boolean) {
      try {
        await api.get('/api/health', { timeout: 5000 })
        if (!live) return
        if (boot) {
          try {
            const [me, regions] = await Promise.all([
              api.get<UserOut>('/api/auth/me'),
              api.get<ProvinceOut[]>('/api/provinces'),
            ])
            if (!live) return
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
    document.documentElement.dataset.theme = theme
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', themes.find((t) => t[0] === theme)![3])
    localStorage.setItem('study.theme', theme)
  }, [theme])
  useEffect(() => {
    document.title = current[1] + ' · Orrery'
    window.scrollTo(0, 0)
    setMobile(false)
    showMenu(false)
  }, [pathname, current])
  useEffect(() => {
    if (isTeacher || health !== 'ready') return
    let live = true
    api
      .get<{ id: number; title: string; subject: string }[]>('/api/harness/sessions')
      .then((res) => {
        if (live && Array.isArray(res.data)) setRecentSessions(res.data.slice(0, 12))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [isTeacher, health, pathname, id])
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
          (focused ? ' focus-mode' : '') +
          (!isTeacher ? ' no-topbar' : '')
        }
      >
        {!focused && (
          <>
            {mobile && (
              <button className="nav-scrim" aria-label="关闭导航" onClick={() => setMobile(false)} />
            )}
            {!isTeacher && (
              <button
                className="icon-btn mobile-only claude-mobile-trigger"
                aria-label="展开导航"
                onClick={() => setMobile(true)}
              >
                <Menu />
              </button>
            )}
            <aside className="sidebar">
              <div className="brand">
                <BrandMark size={26} className="shrink-0" />
                <b style={{ fontFamily: 'var(--font-serif)', fontSize: 18, letterSpacing: '-0.02em', fontWeight: 600 }}>
                  Orrery
                </b>
                <button
                  className="icon-btn desktop-only ml-auto !w-7 !h-7"
                  onClick={() => {
                    localStorage.setItem('study.compact', String(!collapsed))
                    collapse(!collapsed)
                  }}
                  title={collapsed ? '展开侧栏' : '收起侧栏'}
                >
                  <PanelLeft size={16} />
                </button>
                <button
                  className="icon-btn mobile-only ml-auto"
                  aria-label="关闭导航"
                  onClick={() => setMobile(false)}
                >
                  <X />
                </button>
              </div>

              {!isTeacher && (
                <button
                  type="button"
                  className="claude-new-btn"
                  title="新讲堂"
                  aria-label="新讲堂"
                  onClick={() => {
                    setMobile(false)
                    navigate('/learn')
                  }}
                >
                  <Plus size={15} />
                  <span>新讲堂</span>
                </button>
              )}

              <nav aria-label="主要导航">
                {isTeacher && <div className="nav-label">教学与教研</div>}
                {nav.map(([path, label, Icon]) => (
                  <Fragment key={path}>
                    <NavLink
                      to={path}
                      end={path === '/'}
                      title={label}
                      onClick={() => setMobile(false)}
                      className={({ isActive }) =>
                        'side-link' + (isActive || activePath === path ? ' selected' : '')
                      }
                    >
                      <Icon />
                      <span>{label}</span>
                    </NavLink>
                  </Fragment>
                ))}
              </nav>

              {!isTeacher && recentSessions.length > 0 && (
                <div className="side-history">
                  <div className="nav-label">最近讲堂</div>
                  {recentSessions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      title={s.title}
                      className={'side-hist-item' + (pathname === '/learn/' + s.id ? ' is-active' : '')}
                      onClick={() => {
                        setMobile(false)
                        navigate('/learn/' + s.id)
                      }}
                    >
                      <MessageSquare size={13} className="opacity-50 shrink-0" />
                      <span className="truncate"><MathText text={s.title} /></span>
                    </button>
                  ))}
                </div>
              )}

              <div className="sidebar-foot" ref={isTeacher ? undefined : account}>
                {isTeacher ? (
                  <>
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
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="claude-account-btn"
                      title={name}
                      aria-expanded={menu}
                      onClick={() => showMenu(!menu)}
                    >
                      <span className="avatar shrink-0">{name[0]}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium truncate">{name}</span>
                        <span className="block text-[11px] muted truncate">
                          {shortName(prov?.name || '考区')}
                          {user.grade ? ' · ' + user.grade : ''}
                        </span>
                      </span>
                      <ChevronDown size={14} className="opacity-60 shrink-0" />
                    </button>

                    {menu && (
                      <div className="claude-account-menu pop-menu">
                        <p>{signedIn ? user.username : '学习者工作台'}</p>
                        <button
                          onClick={() => {
                            showMenu(false)
                            settings('model')
                          }}
                        >
                          <Bot size={15} />
                          模型与 ChatGPT 订阅
                        </button>
                        <button
                          onClick={() => {
                            showMenu(false)
                            settings('province')
                          }}
                        >
                          <MapPin size={15} />
                          考区与年级（{shortName(prov?.name || '设置')}）
                        </button>
                        <button
                          onClick={() => {
                            showMenu(false)
                            settings('tasks')
                          }}
                        >
                          <ListChecks size={15} />
                          后台任务
                        </button>
                        <button
                          onClick={() => {
                            showMenu(false)
                            navigate('/exams')
                          }}
                        >
                          <NotebookPen size={15} />
                          真题测验与错题本
                        </button>
                        <button
                          onClick={() => {
                            showMenu(false)
                            navigate('/notes')
                          }}
                        >
                          <BookOpenText size={15} />
                          讲义与笔记
                        </button>
                        <button
                          onClick={() => {
                            showMenu(false)
                            navigate('/classes')
                          }}
                        >
                          <Users size={15} />
                          我的班级
                        </button>
                        <button
                          onClick={() => {
                            showMenu(false)
                            navigate('/provinces')
                          }}
                        >
                          <Map size={15} />
                          全国 31 省考情
                        </button>
                        <button
                          onClick={() => {
                            showMenu(false)
                            showAuth(true)
                          }}
                        >
                          <LogIn size={15} />
                          登录 / 注册账号
                        </button>
                        {signedIn && (
                          <button onClick={() => switchUser(fallbackUsers[0])}>退出登录</button>
                        )}
                        <p>外观主题</p>
                        <div className="claude-theme-grid">
                          {themes.map(([key, label, Icon]) => (
                            <button
                              key={key}
                              type="button"
                              aria-pressed={theme === key}
                              className={
                                theme === key
                                  ? '!bg-[var(--soft)] !text-[var(--primary)] font-medium'
                                  : ''
                              }
                              onClick={() => {
                                setTheme(key)
                                showMenu(false)
                              }}
                            >
                              <Icon size={12} />
                              <span>{label}</span>
                            </button>
                          ))}
                        </div>
                        <p>演示身份</p>
                        {fallbackUsers.map((u) => (
                          <button
                            key={u.id}
                            onClick={() => {
                              showMenu(false)
                              switchUser(u)
                            }}
                          >
                            <span className="avatar !w-6 !h-6 text-xs">{u.display_name[0]}</span>
                            <span className="flex-1 truncate text-xs">{shortName(u.display_name)}</span>
                            {user.id === u.id && <Check size={14} className="text-[var(--primary)]" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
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
                  className="ai-launch"
                  onClick={() => askCopilot()}
                  title="Orrery 助教 (Ctrl / Cmd + K)"
                >
                  <Sparkles size={16} />
                  AI 助教<kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} K</kbd>
                </button>
                <div className="account" ref={isTeacher ? account : undefined}>
                  <button
                    className="top-btn"
                    aria-expanded={menu}
                    aria-label="切换用户与外观设置"
                    onClick={() => showMenu(!menu)}
                  >
                    <span className="avatar">{name[0]}</span>
                    <span className="user-name">{name}</span>
                    <ChevronDown size={15} />
                  </button>
                  {menu && (
                    <div className="user-list pop-menu">
                      <p>{signedIn ? user.username : '演示模式'}</p>
                      <button
                        onClick={() => {
                          showMenu(false)
                          showAuth(true)
                        }}
                      >
                        登录 / 注册账号
                      </button>
                      {!isTeacher && (
                        <>
                          <button
                            onClick={() => {
                              showMenu(false)
                              navigate('/wrong')
                            }}
                          >
                            <BookMarked size={15} />
                            智能错题本
                          </button>
                          <button
                            onClick={() => {
                              showMenu(false)
                              navigate('/classes')
                            }}
                          >
                            <Users size={15} />
                            我的班级
                          </button>
                          <button
                            onClick={() => {
                              showMenu(false)
                              navigate('/provinces')
                            }}
                          >
                            <Map size={15} />
                            全国 31 省考情地图
                          </button>
                        </>
                      )}
                      {signedIn && (
                        <button onClick={() => switchUser(fallbackUsers[0])}>退出登录并返回演示</button>
                      )}
                      <p>界面外观</p>
                      <div className="px-2 pb-1 flex gap-1">
                        {themes.map(([key, label, Icon]) => (
                          <button
                            key={key}
                            type="button"
                            aria-pressed={theme === key}
                            className={'flex-1 justify-center !py-1.5 text-xs ' + (theme === key ? '!bg-[var(--soft)] !text-[var(--blue)]' : '')}
                            onClick={() => setTheme(key)}
                          >
                            <Icon size={13} />
                            <span>{label.slice(0, 2)}</span>
                          </button>
                        ))}
                      </div>
                      <p>切换演示账号</p>
                      {fallbackUsers.map((u) => (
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
          {health === 'loading' && !provinces.length && !isSharePage ? (
            fallback
          ) : health === 'failed' && !isSharePage ? (
            <>
              <ErrorNotice error={failure} retry={reload} />
              <button className="btn" onClick={() => switchUser(fallbackUsers[0])}>
                返回演示账号
              </button>
            </>
          ) : (
            <Suspense fallback={fallback}>
              <Routes key={String(Boolean(provinces.length))}>
                <Route
                  path="/auth"
                  element={
                    <AuthModal
                      onSuccess={switchUser}
                      onClose={() => navigate(nav[0][0], { replace: true })}
                    />
                  }
                />
                <Route path="/share/:slug" element={<ShareArtifactPage />} />
                <Route path="/gallery" element={<GalleryPage />} />
                <Route path="/subjects/:subject" element={<SubjectHall />} />
                <Route path="/learn" element={<LearnStudio />} />
                <Route path="/learn/:sessionId" element={<LearnStudio />} />
                <Route path="/textbooks" element={<TextbookStudio />} />
                <Route path={isTeacher ? '/teacher/classes' : '/classes'} element={<Classes />} />
                {isTeacher ? (
                  <>
                    <Route path="/teacher" element={<Teacher />} />
                    <Route path="/teacher/resources" element={<Resources />} />
                    <Route path="/teacher/studio" element={<Studio />} />
                    <Route path="/teacher/review" element={<Review />} />
                    <Route
                      path="/teacher/provinces"
                      element={<ProvincesHub onProfileSaved={updateProfile} />}
                    />
                  </>
                ) : (
                  <>
                    <Route path="/" element={<Dashboard offline={offline || !provinces.length} />} />
                    <Route path="/exams" element={<Exams />} />
                    <Route path="/exams/take/:quizId" element={<Exams />} />
                    <Route path="/exams/review/:submissionId" element={<Exams />} />
                    <Route path="/adaptive" element={<SnapSolve />} />
                    <Route path="/snap" element={<SnapSolve />} />
                    <Route path="/graph" element={<KnowledgeGraph />} />
                    <Route path="/flashcards" element={<FlashcardsDeck />} />
                    <Route path="/notes" element={<NotesStudio />} />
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
        {auth && pathname !== '/auth' && <AuthModal onClose={() => showAuth(false)} onSuccess={switchUser} />}
        <CopilotDrawer page={current[1]} />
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
            {toast.tone === 'error' ? (
              <CircleAlert size={17} className="text-rose-300" />
            ) : (
              <CheckCircle2 size={17} className="text-emerald-300" />
            )}
            <span className="whitespace-pre-wrap">{toast.message}</span>
          </div>
        )}
      </div>
    </WorkspaceContext.Provider>
  )
}
