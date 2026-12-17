import { useEffect, useState, type FormEvent } from 'react'
import {
  CheckCircle2,
  Cloud,
  Database,
  Download,
  HardDrive,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
} from 'lucide-react'
import {
  api,
  errorMessage,
  getActiveBaseUrl,
  getDefaultServerUrl,
  isCustomRemoteServer,
  probeServerHealth,
  setServerUrl,
  type ServerHealthInfo,
} from './api'
import { SpatialDrawer, TactileButton } from './design'
import { useWorkspace } from './ui'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

let cachedInstallPrompt: BeforeInstallPromptEvent | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    cachedInstallPrompt = e as BeforeInstallPromptEvent
  })
}

export default function ServerConnectionDrawer({
  open,
  onOpenChange,
  health,
  signedIn,
  onServerChanged,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  health: ServerHealthInfo | null
  signedIn: boolean
  onServerChanged: () => void
}) {
  const { notify } = useWorkspace()
  const [draftUrl, setDraftUrl] = useState('')
  const [testing, setTesting] = useState(false)
  const [probeResult, setProbeResult] = useState<{
    url: string
    latencyMs: number
    health: ServerHealthInfo
  } | null>(null)
  const [probeError, setProbeError] = useState('')

  // PWA install prompt
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => cachedInstallPrompt,
  )
  const [installingPwa, setInstallingPwa] = useState(false)
  const [isStandalone, setIsStandalone] = useState(false)

  // Change password state (for signed-in real accounts)
  const [currentPwd, setCurrentPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [pwdBusy, setPwdBusy] = useState(false)
  const [pwdError, setPwdError] = useState('')

  useEffect(() => {
    if (!open) return
    setDraftUrl(getActiveBaseUrl())
    setProbeResult(null)
    setProbeError('')
    setPwdError('')
    setCurrentPwd('')
    setNewPwd('')
    setConfirmPwd('')
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    setIsStandalone(Boolean(standalone))
    setInstallPrompt(cachedInstallPrompt)
  }, [open])

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      cachedInstallPrompt = e as BeforeInstallPromptEvent
      setInstallPrompt(cachedInstallPrompt)
    }
    const onInstalled = () => {
      cachedInstallPrompt = null
      setInstallPrompt(null)
      setIsStandalone(true)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const activeStoredUrl = getActiveBaseUrl()
  const hasCustomServer = isCustomRemoteServer()
  const isCloudProd = health?.mode === 'production' || health?.database === 'postgresql'

  async function handleTest() {
    if (testing) return
    setTesting(true)
    setProbeError('')
    setProbeResult(null)
    try {
      const probeTarget = draftUrl.trim() || getDefaultServerUrl()
      const res = await probeServerHealth(probeTarget)
      setProbeResult(res)
      notify(`连接成功（${res.latencyMs} ms）`)
    } catch (err) {
      setProbeError(errorMessage(err))
    } finally {
      setTesting(false)
    }
  }

  async function handleApplyServer(targetUrl: string) {
    setTesting(true)
    setProbeError('')
    try {
      const trimmed = targetUrl.trim()
      const isResetToDefault = !trimmed
      const probeTarget = isResetToDefault ? getDefaultServerUrl() : trimmed
      const res = await probeServerHealth(probeTarget)
      setServerUrl(isResetToDefault ? '' : res.url)
      notify(
        isResetToDefault
          ? '已切回当前默认 / 本机便携服务'
          : `已切换至远程服务器：${res.url}`,
      )
      onOpenChange(false)
      onServerChanged()
    } catch (err) {
      setProbeError(errorMessage(err))
    } finally {
      setTesting(false)
    }
  }

  async function handleInstallPwa() {
    if (!installPrompt || installingPwa) return
    setInstallingPwa(true)
    try {
      await installPrompt.prompt()
      const choice = await installPrompt.userChoice
      if (choice.outcome === 'accepted') {
        notify('正在将 Orrery 安装为独立应用窗口…')
        cachedInstallPrompt = null
        setInstallPrompt(null)
      }
    } catch {
      /* user cancelled */
    } finally {
      setInstallingPwa(false)
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault()
    setPwdError('')
    if (!currentPwd) {
      setPwdError('请输入当前密码')
      return
    }
    if (newPwd.length < 6) {
      setPwdError('新密码至少需要 6 位字符')
      return
    }
    if (newPwd !== confirmPwd) {
      setPwdError('两次输入的新密码不一致')
      return
    }
    setPwdBusy(true)
    try {
      await api.post('/api/auth/change-password', {
        current_password: currentPwd,
        new_password: newPwd,
      })
      setCurrentPwd('')
      setNewPwd('')
      setConfirmPwd('')
      notify('账号密码已更新')
    } catch (err) {
      setPwdError(errorMessage(err))
    } finally {
      setPwdBusy(false)
    }
  }

  return (
    <SpatialDrawer
      open={open}
      onOpenChange={onOpenChange}
      direction="right"
      title="服务器与数据模式"
      description="切换本机离线库或班级云服务器，管理应用安装与密码。"
    >
      <div className="space-y-6">
        {/* Section 1: Current Active Environment */}
        <section className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="orrery-section-num">当前连接状态</span>
            <span
              className={
                'badge ' + (isCloudProd ? 'teal' : 'blue')
              }
            >
              {isCloudProd ? '云端正式版' : '本机便携版'}
            </span>
          </div>

          <div className="space-y-1.5 text-[13px] text-[var(--ink-2)]">
            <div className="flex items-center gap-2">
              {activeStoredUrl ? (
                <Cloud size={15} className="text-[var(--emerald)] shrink-0" />
              ) : (
                <HardDrive size={15} className="text-[var(--indigo)] shrink-0" />
              )}
              <span className="font-medium text-[var(--ink)] break-all">
                {activeStoredUrl || '当前站点 / 本机默认服务（同源）'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--muted)] pt-1">
              <span className="inline-flex items-center gap-1">
                <Database size={13} />
                数据库：{health?.database === 'postgresql' ? 'PostgreSQL（多人并发）' : 'SQLite（便携单文件）'}
              </span>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck size={13} />
                认证：{health?.allow_demo_auth === false ? '正式账号强制登录' : '本机免密体验开启'}
              </span>
              <span className="inline-flex items-center gap-1">
                <Server size={13} />
                版本：v{health?.version || '7.0.0'}
              </span>
            </div>

            {health?.portable_data_dir && (
              <div className="mt-2 rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-1.5 font-mono text-[13px] text-[var(--ink-2)] break-all">
                便携数据目录：{health.portable_data_dir}
              </div>
            )}
          </div>
        </section>

        {/* Section 2: Switch Remote Server / Local Portable Mode */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="orrery-section-num">切换远程服务器 / 本机便携库</span>
          </div>

          <p className="text-[13px] leading-relaxed text-[var(--muted)] m-0">
            留空表示连接当前打开的本机便携服务（数据保存在软件旁边的 <code className="font-mono">OrreryData</code> 目录）；填写云服务器域名即可连入班级在线版（每个服务器独立保存登录凭证）。
          </p>

          <div className="space-y-2">
            <label className="block text-[13px] font-medium text-[var(--ink-2)]" htmlFor="orrery-server-url-input">
              目标服务器地址
            </label>
            <input
              id="orrery-server-url-input"
              type="url"
              className="field w-full font-mono text-[13.5px]"
              placeholder="留空用本机默认，或填 https://study.yourdomain.com"
              value={draftUrl}
              onChange={(e) => {
                setDraftUrl(e.target.value)
                setProbeError('')
              }}
              disabled={testing}
            />
          </div>

          {probeError && (
            <div className="rounded-[var(--radius-sm)] border border-[var(--crimson)]/30 bg-[var(--crimson-soft)] px-3 py-2 text-[13px] text-[var(--crimson)]">
              {probeError}
            </div>
          )}

          {probeResult && (
            <div className="rounded-[var(--radius-sm)] border border-[var(--emerald)]/35 bg-[var(--emerald-soft)] px-3 py-2 text-[13px] text-[var(--emerald)] flex flex-wrap items-center gap-2">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>
                已连通（{probeResult.latencyMs} ms）·{' '}
                {probeResult.health.database === 'postgresql' ? 'PostgreSQL' : 'SQLite'} ·{' '}
                {probeResult.health.allow_demo_auth === false ? '正式认证' : '本机便携'}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <TactileButton
              type="button"
              variant="outline"
              size="sm"
              loading={testing}
              iconLeft={<Wifi size={14} />}
              onClick={() => void handleTest()}
            >
              测试连通性
            </TactileButton>
            <TactileButton
              type="button"
              variant="primary"
              size="sm"
              loading={testing}
              iconLeft={<RefreshCw size={14} />}
              onClick={() => void handleApplyServer(draftUrl)}
            >
              保存并切换
            </TactileButton>
            {hasCustomServer && (
              <TactileButton
                type="button"
                variant="ghost"
                size="sm"
                disabled={testing}
                onClick={() => {
                  setDraftUrl('')
                  void handleApplyServer('')
                }}
              >
                切回本机默认
              </TactileButton>
            )}
          </div>
        </section>

        {/* Section 3: Install as Desktop / Mobile App (PWA) */}
        <section className="border-t border-[var(--line)] pt-5 space-y-2.5">
          <span className="orrery-section-num">安装为桌面 / 手机独立应用</span>
          {isStandalone ? (
            <p className="text-[13px] text-[var(--emerald)] flex items-center gap-1.5 m-0">
              <CheckCircle2 size={14} />
              当前已以独立应用窗口模式运行。
            </p>
          ) : installPrompt ? (
            <div className="space-y-2">
              <p className="text-[13px] text-[var(--muted)] m-0">
                可一键安装到桌面或任务栏，获得独立软件窗口并支持离线缓存。
              </p>
              <TactileButton
                type="button"
                variant="outline"
                size="sm"
                loading={installingPwa}
                iconLeft={<Download size={14} />}
                onClick={() => void handleInstallPwa()}
              >
                安装 Orrery 到桌面
              </TactileButton>
            </div>
          ) : (
            <p className="text-[13px] leading-relaxed text-[var(--muted)] m-0">
              在 Edge / Chrome 访问 HTTPS 站点时，点击地址栏右侧的「安装应用」图标即可创建桌面快捷方式；iPhone / iPad 请在 Safari 中点击「分享 → 添加到主屏幕」；本机离线使用可直接双击根目录的 <code className="font-mono">Orrery.bat</code>。
            </p>
          )}
        </section>

        {/* Section 4: Account Password Update (only for authenticated real accounts) */}
        {signedIn && (
          <section className="border-t border-[var(--line)] pt-5 space-y-3">
            <div className="flex items-center gap-1.5">
              <KeyRound size={14} className="text-[var(--vermilion)]" />
              <span className="orrery-section-num">修改账号密码</span>
            </div>
            <form onSubmit={handleChangePassword} className="space-y-2.5">
              <input
                type="password"
                className="field w-full text-[13.5px]"
                placeholder="当前密码"
                autoComplete="current-password"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                disabled={pwdBusy}
              />
              <input
                type="password"
                className="field w-full text-[13.5px]"
                placeholder="新密码（至少 6 位）"
                autoComplete="new-password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                disabled={pwdBusy}
              />
              <input
                type="password"
                className="field w-full text-[13.5px]"
                placeholder="确认新密码"
                autoComplete="new-password"
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                disabled={pwdBusy}
              />
              {pwdError && (
                <p className="text-[13px] text-[var(--crimson)] m-0">{pwdError}</p>
              )}
              <TactileButton type="submit" variant="outline" size="sm" loading={pwdBusy}>
                更新密码
              </TactileButton>
            </form>
          </section>
        )}
      </div>
    </SpatialDrawer>
  )
}
