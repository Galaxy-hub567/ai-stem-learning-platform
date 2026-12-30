import { Suspense, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useTactileFeedback } from './design/feedback'
import WelcomeLanding from './WelcomeLanding'
import { lazyModule, PanelLoading } from './lazyModule'
import type { ProvinceOut, UserOut } from './types'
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

const WorkspaceApp = lazyModule(() => import('./App'))

// Keep cross-tab account changes visible without covering drawer actions.
const sessionToast = { position: 'top-center' } as const

// The install event can fire before the drawer registers its own listener.
// Forward its methods, keeping the original trusted event as their receiver.
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> }
let installPrompt: InstallPrompt | undefined
function rememberPrompt(event: Event) {
  event.preventDefault()
  installPrompt = event as InstallPrompt
}
function forgetPrompt() {
  installPrompt = undefined
}
window.addEventListener('beforeinstallprompt', rememberPrompt)
window.addEventListener('appinstalled', forgetPrompt)

const ServerPanel = lazyModule(async () => {
  const panel = await import('./ServerPanel')
  window.removeEventListener('beforeinstallprompt', rememberPrompt)
  window.removeEventListener('appinstalled', forgetPrompt)
  if (installPrompt) {
    const { userChoice } = installPrompt
    const prompt = installPrompt.prompt.bind(installPrompt)
    forgetPrompt()
    window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt, userChoice }))
  }
  return panel
}, (props) => props.onClose())

type ThemeWorld = 'paper' | 'night-lamp'

function normalizeTheme(raw: string | null | undefined): ThemeWorld {
  if (raw === 'night-lamp') return 'night-lamp'
  return 'paper'
}

export const fallbackUsers: UserOut[] = [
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

export default function SessionGate({ initialUser }: { initialUser: string }) {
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
        sessionToast,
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

type SessionProps = {
  id: string
  initialUserData?: UserOut
  switchUser: (user: UserOut, token?: string) => void
  onServerChanged: () => void
}

function useSession({ id, initialUserData, switchUser }: SessionProps) {
  const [user, setUser] = useState<UserOut>(
    () => initialUserData ?? fallbackUsers.find((u) => u.id === id) ?? fallbackUsers[0],
  )
  const [needsLogin, setNeedsLogin] = useState(false)
  const [serverHealth, setServerHealth] = useState<ServerHealthInfo | null>(null)
  const signedIn = !!getAuthToken()
  const [provinces, setProvinces] = useState<ProvinceOut[]>([])
  const [health, setHealth] = useState<'loading' | 'offline' | 'ready' | 'failed'>('loading')
  const [failure, setFailure] = useState('')
  const [attempt, retry] = useState(0)
  const [panel, settings] = useState<'model' | 'province' | 'tasks' | 'server' | null>(null)
  // Keep the public cover and the signed-in reading surface independent.
  const themeKey = signedIn ? 'study.workspace.theme' : 'study.theme'
  const [theme, setTheme] = useState<ThemeWorld>(() => {
    try {
      const saved = localStorage.getItem(themeKey)
      if (saved) return normalizeTheme(saved)
    } catch { /* Storage is optional. */ }
    return signedIn ? 'night-lamp' : 'paper'
  })
  const feedback = useTactileFeedback()
  const navigate = useNavigate()
  const isNightLamp = theme === 'night-lamp'

  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    if (tone === 'error') {
      toast.error(message)
    } else {
      toast.success(message)
    }
  }, [])

  const toggleTheme = useCallback(() => {
    feedback.toggle(!isNightLamp)
    setTheme((prev) => (prev === 'paper' ? 'night-lamp' : 'paper'))
  }, [feedback, isNightLamp])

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
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'night-lamp' ? '#0d0c0c' : '#ffffff')
    try {
      localStorage.setItem(themeKey, theme)
    } catch {
      /* ignore */
    }
  }, [theme, themeKey])

  const reload = () => {
    if (!provinces.length) setHealth('loading')
    retry((a) => a + 1)
  }

  return {
    id, user, setUser, provinces, switchUser, signedIn, serverHealth,
    needsLogin, setNeedsLogin, health, failure, reload, panel, settings, theme, toggleTheme,
    navigate, notify,
  }
}

export type SessionState = ReturnType<typeof useSession>

function Session(props: SessionProps) {
  const session = useSession(props)
  const {
    user, provinces, navigate, settings, notify, theme, toggleTheme, serverHealth,
    signedIn, switchUser, panel, needsLogin, health,
  } = session
  const { pathname } = useLocation()
  const isSharePage = pathname.startsWith('/share/')
  const welcome = needsLogin && !isSharePage && health === 'ready'

  useEffect(() => {
    if (welcome) {
      const site = document.querySelector<HTMLMetaElement>('meta[name="orrery-site"]')?.content
      document.title = site ? `${site} · Orrery` : 'Orrery · 高中数理化学习助手'
      window.scrollTo(0, 0)
    }
  }, [welcome, pathname])

  // A cold anonymous visit may only have the welcome assets cached.
  const anonymous = !isSharePage && !signedIn && !props.initialUserData
  const loading = <div className="content muted py-12 text-center" role="status">加载中…</div>
  if (anonymous && health === 'loading') return loading

  return (
    <>
      {anonymous && !props.id && health === 'offline' ? (
        <div className="offline" role="alert">
          <span>后端服务未连接，请确认服务已启动或切换服务器地址</span>
          <button className="btn" onClick={() => settings('server')}>切换服务器</button>
          <button className="btn" onClick={session.reload}>重试</button>
        </div>
      ) : welcome ? (
        <WelcomeLanding
          provinces={provinces}
          isNightLamp={theme === 'night-lamp'}
          onToggleTheme={toggleTheme}
          serverHealth={serverHealth}
          onOpenServerSettings={() => settings('server')}
          onAuthenticated={switchUser}
        />
      ) : (
        <Suspense fallback={loading}>
          <WorkspaceApp {...session} />
        </Suspense>
      )}
      {panel === 'server' && (
        <Suspense fallback={<PanelLoading />}>
          <ServerPanel
            workspace={{ user, provinces, navigate, settings, notify, offline: health === 'offline' }}
            health={serverHealth}
            signedIn={signedIn}
            onServerChanged={props.onServerChanged}
            onClose={() => settings(null)}
          />
        </Suspense>
      )}
    </>
  )
}
