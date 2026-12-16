import { useEffect, useState, type FormEvent } from 'react'
import {
  Activity,
  ArrowRight,
  Atom,
  BookOpen,
  Check,
  CircleAlert,
  CircleCheck,
  ExternalLink,
  FlaskConical,
  KeyRound,
  MapPin,
  Monitor,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sigma,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { api, errorMessage } from './api'
import {
  deleteKeychainSecret,
  getDesktopRuntimeInfo,
  isTauriDesktop,
  saveKeychainSecret,
  type DesktopRuntimeInfo,
} from './desktopBridge'
import type {
  LLMConfigOut,
  LLMTestRequest,
  LLMTestResponse,
  ProvinceOut,
  UserOut,
  UserProfileUpdate,
} from './types'
import type { ChatGPTAccountInfo, LLMCatalog } from './ModelSwitcher'
import { ErrorNotice, Loading, Modal, ProvinceOptions, useLoad, useWorkspace } from './ui'
import { MathText } from './MathText'

type Close = { onClose: () => void }
const grades = ['高一', '高二', '高三'] as const
const subjects = [
  { key: 'math', name: '数学', Icon: Sigma },
  { key: 'physics', name: '物理', Icon: Atom },
  { key: 'chemistry', name: '化学', Icon: FlaskConical },
] as const

export function ProvinceSettings({ onClose, onSaved }: Close & { onSaved: (user: UserOut) => void }) {
  const { user, provinces, navigate } = useWorkspace()
  const [code, setCode] = useState(user.province_code)
  const teacher = user.role === 'teacher'
  const [grade, setGrade] = useState(() => grades.find((g) => g === user.grade) ?? '高三')
  const profile = useLoad(
    async () => (await api.get<ProvinceOut>('/api/provinces/' + encodeURIComponent(code))).data,
    [code],
  )
  const region = profile.data?.code === code ? profile.data : provinces.find((p) => p.code === code)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const nextProfile: UserProfileUpdate = { province_code: code }
      if (!teacher) nextProfile.grade = grade
      const { data } = await api.patch<UserOut>('/api/users/me/profile', nextProfile)
      onSaved(data)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal drawer title={teacher ? '考区考情' : '考区与年级'} onClose={onClose}>
      <form onSubmit={save} className="stack province-form">
        <div className={teacher ? 'grid' : 'grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3'}>
          <label className="grid gap-2">
            目标考区
            <select
              className="field"
              disabled={saving}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            >
              <ProvinceOptions provinces={provinces} allValue="ALL" allLabel="全国通用（综合复习）" />
            </select>
          </label>
          {!teacher && (
            <label className="grid gap-2">
              当前年级
              <select
                className="field"
                disabled={saving}
                value={grade}
                onChange={(e) => setGrade(grades[e.target.selectedIndex])}
              >
                {grades.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {profile.error && <ErrorNotice error={profile.error} retry={profile.reload} />}
        {profile.loading && !region && <Loading />}
        {region && (
          <div>
            <div className="space-y-2 rounded-lg bg-[var(--paper)] p-4 leading-relaxed">
              <div className="row justify-between">
                <span className="badge blue">{region.exam_region || '全国通用'}</span>
                <button
                  type="button"
                  className="link text-xs"
                  onClick={() => {
                    onClose()
                    navigate(teacher ? '/teacher/provinces' : '/provinces')
                  }}
                >
                  对比全国 31 省考情
                  <ArrowRight size={13} />
                </button>
              </div>
              <p className="flex items-start gap-2 font-semibold">
                <MapPin size={17} className="mt-0.5 shrink-0 text-[var(--blue)]" />
                {region.exam_mode}
              </p>
              <p className="muted flex items-start gap-2 text-sm">
                <BookOpen size={17} className="mt-0.5 shrink-0" />
                {region.textbook_version}
              </p>
            </div>
            {subjects.map(({ key, name, Icon }) => (
              <section
                key={key}
                className="space-y-2 border-b border-[var(--line)] py-5 last:pb-0 last:border-0"
              >
                <h3 className="flex items-center gap-2 text-base font-semibold">
                  <Icon size={18} className="text-[var(--teal)]" />
                  {name}
                </h3>
                <p className="leading-7">
                  <MathText
                    text={region[(key + '_style') as 'math_style' | 'physics_style' | 'chemistry_style']}
                  />
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {region.high_freq_topics[key]?.map((topic) => (
                    <span key={topic} className="badge">
                      <MathText text={topic} />
                    </span>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
        {error && <ErrorNotice error={error} />}
        <div className="row province-actions sticky bottom-0 justify-end border-t border-line bg-[var(--surface)] py-4">
          <button type="button" className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={saving || !region}>
            <Check size={16} />
            {saving ? '保存中…' : '保存设置'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function ChatGPTOAuthModal({
  accounts,
  activeAccount,
  onClose,
  onSuccess,
}: {
  accounts: ChatGPTAccountInfo[]
  activeAccount?: ChatGPTAccountInfo | null
  onClose: () => void
  onSuccess: () => void
}) {
  const { notify } = useWorkspace()
  const [selectedVal, setSelectedVal] = useState<string>(activeAccount ? String(activeAccount.id) : 'add')
  const [allowBg, setAllowBg] = useState<boolean>(activeAccount?.allow_background ?? false)
  const [pendingSession, setPendingSession] = useState<{
    session_id: string
    auth_url: string
    loopback_ready: boolean
  } | null>(null)
  const [manualUrl, setManualUrl] = useState('')
  const [showManual, setShowManual] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')

  const selectedAccount = accounts.find((a) => String(a.id) === selectedVal) ?? null

  useEffect(() => {
    if (!pendingSession) return
    let alive = true
    const timer = window.setInterval(async () => {
      try {
        const { data } = await api.get<{
          status: 'pending' | 'succeeded' | 'failed' | 'expired'
          account?: ChatGPTAccountInfo
          error?: string
        }>('/api/oauth/chatgpt/status/' + encodeURIComponent(pendingSession.session_id))
        if (!alive) return
        if (data.status === 'succeeded' && data.account) {
          window.clearInterval(timer)
          setPendingSession(null)
          notify(`已授权连接 ChatGPT 账号：${data.account.email}`)
          onSuccess()
        } else if (data.status === 'failed' || data.status === 'expired') {
          window.clearInterval(timer)
          setPendingSession(null)
          setErr(data.error || 'ChatGPT 浏览器授权未完成，请重试。')
        }
      } catch {
        /* keep polling */
      }
    }, 1500)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [pendingSession, notify, onSuccess])

  async function startBrowserAuth() {
    setBusy('auth')
    setErr('')
    try {
      const { data } = await api.post<{
        session_id: string
        auth_url: string
        redirect_uri: string
        loopback_ready: boolean
      }>('/api/oauth/chatgpt/start', { allow_background: allowBg })
      setPendingSession(data)
      if (!data.loopback_ready) setShowManual(true)
      window.open(data.auth_url, '_blank', 'noopener,noreferrer')
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function submitManualCallback(e: FormEvent) {
    e.preventDefault()
    if (!pendingSession || !manualUrl.trim()) return
    setBusy('manual')
    setErr('')
    try {
      const { data } = await api.post<{ ok: boolean; account: ChatGPTAccountInfo }>(
        '/api/oauth/chatgpt/callback-manual',
        { session_id: pendingSession.session_id, callback_url: manualUrl.trim() },
      )
      setPendingSession(null)
      notify(`已授权连接 ChatGPT 账号：${data.account.email}`)
      onSuccess()
    } catch (ex) {
      setErr(errorMessage(ex))
    } finally {
      setBusy('')
    }
  }

  async function switchAccount(id: number) {
    setBusy('select')
    setErr('')
    try {
      await api.post(`/api/oauth/chatgpt/accounts/${id}/select`)
      notify('已切换当前 ChatGPT 授权账号')
      onSuccess()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function toggleBackground(next: boolean) {
    setAllowBg(next)
    if (selectedAccount) {
      try {
        await api.patch(`/api/oauth/chatgpt/accounts/${selectedAccount.id}`, { allow_background: next })
      } catch {
        /* non-blocking */
      }
    }
  }

  async function removeAccount(id: number) {
    if (!confirm('确认断开此 ChatGPT 授权账号并清除本地凭据？')) return
    setBusy('delete')
    setErr('')
    try {
      await api.delete(`/api/oauth/chatgpt/accounts/${id}`)
      notify('已断开该 ChatGPT 账号')
      onSuccess()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal title="ChatGPT" onClose={onClose}>
      <div className="stack">
        <select
          className="field w-full"
          aria-label="选择或添加 ChatGPT 账号"
          value={selectedVal}
          onChange={(e) => {
            setSelectedVal(e.target.value)
            const hit = accounts.find((a) => String(a.id) === e.target.value)
            if (hit) setAllowBg(hit.allow_background)
          }}
        >
          <option value="add">Add another account or workspace（添加新 ChatGPT 账号）</option>
          {accounts.map((a) => (
            <option key={a.id} value={String(a.id)}>
              {a.email} · {a.plan_type.toUpperCase()} {a.is_active ? '（当前生效）' : ''}
            </option>
          ))}
        </select>

        <p className="muted text-xs leading-6">
          Orrery 将您的 ChatGPT OAuth 授权凭据保存在本机数据库中，<strong>无需安装任何 CLI</strong>。
          启用此连接后，相关对话上下文与教材内容将通过官方加密通道直接发送至 OpenAI，用量遵循您的
          ChatGPT Plus / Pro 订阅计划限额。
        </p>

        <label className="flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3.5 cursor-pointer">
          <input
            type="checkbox"
            checked={allowBg}
            onChange={(e) => void toggleBackground(e.target.checked)}
            className="mt-1"
          />
          <span className="text-xs leading-5">
            <strong className="block text-sm text-[var(--ink)]">
              Allow background use for all ChatGPT accounts
            </strong>
            <span className="muted">允许异步出题、错题巩固等后台任务使用您的 ChatGPT 订阅额度。</span>
          </span>
        </label>

        <div className="row text-xs muted gap-4">
          <a
            href="https://openai.com/policies/privacy-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-[var(--ink)]"
          >
            OpenAI privacy
          </a>
          <a
            href="https://chatgpt.com/#settings/Subscription"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-[var(--ink)]"
          >
            Manage usage
          </a>
        </div>

        {pendingSession && (
          <div className="rounded-xl border border-[var(--blue)] bg-[var(--soft)] p-3.5 space-y-2.5 text-xs">
            <div className="row justify-between font-semibold text-[var(--blue)]">
              <span className="row">
                <RefreshCw size={14} className="animate-spin" />
                正在等待浏览器完成 OpenAI 登录授权…
              </span>
              <a
                href={pendingSession.auth_url}
                target="_blank"
                rel="noopener noreferrer"
                className="link text-xs"
              >
                重新打开登录页
                <ExternalLink size={12} />
              </a>
            </div>
            <p className="muted leading-5">
              已在新标签页打开 <code>auth.openai.com</code>。登录您的 ChatGPT 账号并确认授权后，本窗口会自动完成绑定。
            </p>
            <button
              type="button"
              className="link text-xs"
              onClick={() => setShowManual((v) => !v)}
            >
              {showManual ? '收起手动回调输入' : '远程服务器部署 / 无法自动回跳？点此粘贴回调链接'}
            </button>
            {showManual && (
              <form className="flex gap-2 pt-1" onSubmit={submitManualCallback}>
                <input
                  className="field flex-1"
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                  placeholder="粘贴浏览器跳转后的 http://localhost:1455/auth/callback?code=... 完整地址"
                />
                <button className="btn primary text-xs" disabled={busy === 'manual' || !manualUrl.trim()}>
                  完成授权
                </button>
              </form>
            )}
          </div>
        )}

        {err && <ErrorNotice error={err} />}

        <div className="row justify-between border-t border-[var(--line)] pt-4">
          <div className="row">
            {selectedAccount && (
              <>
                {!selectedAccount.is_active && (
                  <button
                    type="button"
                    className="btn text-xs"
                    disabled={!!busy}
                    onClick={() => void switchAccount(selectedAccount.id)}
                  >
                    设为当前账号
                  </button>
                )}
                <button
                  type="button"
                  className="btn ghost text-xs text-[var(--rose)]"
                  disabled={!!busy}
                  onClick={() => void removeAccount(selectedAccount.id)}
                >
                  <Trash2 size={13} />
                  移除
                </button>
              </>
            )}
          </div>
          <div className="row">
            <button type="button" className="btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy === 'auth'}
              onClick={() => void startBrowserAuth()}
            >
              <Sparkles size={15} />
              {busy === 'auth' ? '正在打开 OpenAI…' : 'Continue with ChatGPT'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

export function ModelSettings({ onClose }: Close) {
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<LLMCatalog>('/api/llm/catalog')).data,
    [],
  )

  return (
    <Modal drawer title="模型中转站与订阅中心" onClose={onClose}>
      {loading && !data ? (
        <Loading />
      ) : error && !data ? (
        <ErrorNotice error={error} retry={reload} />
      ) : data ? (
        <RelayHub catalog={data} reload={reload} />
      ) : (
        <ErrorNotice error="暂无模型目录" retry={reload} />
      )}
    </Modal>
  )
}

function RelayHub({ catalog, reload }: { catalog: LLMCatalog; reload: () => void }) {
  const { notify } = useWorkspace()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showChatGPTModal, setShowChatGPTModal] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [customModel, setCustomModel] = useState('')
  const [busy, setBusy] = useState('')
  const [testRes, setTestRes] = useState<LLMTestResponse | null>(null)
  const [err, setErr] = useState('')
  const [runtimeInfo, setRuntimeInfo] = useState<DesktopRuntimeInfo | null>(null)

  useEffect(() => {
    void getDesktopRuntimeInfo().then(setRuntimeInfo)
  }, [])

  const active = catalog.active
  const sub = catalog.subscriptions[0]
  const oauthAccounts = sub?.accounts ?? []
  const activeOAuth = sub?.active_account ?? null

  function openEditor(p: LLMCatalog['api_providers'][number]) {
    setEditingId(p.id)
    setBaseUrl(p.base_url || '')
    setApiKey('')
    setCustomModel(p.models[0] || '')
    setTestRes(null)
    setErr('')
  }

  async function activateModel(provider: string, modelName: string, effort = active.reasoning_effort || 'medium') {
    setBusy('switch')
    setErr('')
    try {
      await api.post<LLMConfigOut>('/api/llm/switch', {
        provider,
        model_name: modelName,
        reasoning_effort: effort,
      })
      notify(`已启用 ${modelName}`)
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function selectChatGPTAccount(accountId: number) {
    setBusy('acct')
    try {
      await api.post(`/api/oauth/chatgpt/accounts/${accountId}/select`)
      notify('已切换 ChatGPT 订阅账号')
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function refreshChatGPTModels() {
    if (!activeOAuth) return
    setBusy('refresh_oauth')
    setErr('')
    try {
      await api.post(`/api/oauth/chatgpt/accounts/${activeOAuth.id}/refresh-models`)
      notify('已从 OpenAI 同步最新订阅模型目录')
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function saveProvider(provider: LLMCatalog['api_providers'][number], activate: boolean) {
    setBusy('save')
    setErr('')
    setTestRes(null)
    try {
      await api.put('/api/llm/credentials/' + provider.id, {
        base_url: baseUrl.trim() || undefined,
        api_key: apiKey.trim() || undefined,
        custom_models: customModel.trim() ? [customModel.trim()] : [],
        activate,
        model_name: customModel.trim() || provider.models[0] || undefined,
      })
      if (isTauriDesktop() && apiKey.trim()) {
        await saveKeychainSecret(provider.id, apiKey.trim())
      }
      notify(activate ? `已接入并启用 ${provider.name.split('（')[0]}` : `已保存 ${provider.name.split('（')[0]} 密钥`)
      setApiKey('')
      setEditingId(null)
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function fetchRemote(providerId: string) {
    setBusy('fetch:' + providerId)
    setErr('')
    try {
      const { data } = await api.post<{ count: number }>(`/api/llm/credentials/${providerId}/fetch-models`)
      notify(`已同步 ${data.count} 个远程可用模型`)
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function testProvider(providerId: string, modelName: string, base?: string, key?: string) {
    setBusy('test:' + providerId)
    setErr('')
    setTestRes(null)
    try {
      const payload: LLMTestRequest = {
        provider: providerId as LLMTestRequest['provider'],
        model_name: modelName,
        base_url: base || undefined,
        api_key: key || undefined,
      }
      const { data } = await api.post<LLMTestResponse>('/api/llm/test', payload)
      setTestRes(data)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function removeProvider(providerId: string) {
    if (!confirm('确认移除此提供商的已存密钥？')) return
    setBusy('del:' + providerId)
    try {
      await api.delete('/api/llm/credentials/' + providerId)
      if (isTauriDesktop()) {
        await deleteKeychainSecret(providerId)
      }
      notify('已移除该提供商密钥')
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function resetActive() {
    setBusy('reset')
    try {
      await api.delete('/api/llm/config')
      notify('已恢复为内置演示引擎')
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="stack">
      {/* Active Model Banner */}
      <div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4">
        <div className="row justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            当前对话生效模型
          </span>
          <span className={active.source === 'unconfigured' ? 'badge' : 'badge teal'}>
            {active.source === 'unconfigured'
              ? '内置演示引擎'
              : active.provider === 'chatgpt_oauth'
                ? 'ChatGPT 浏览器授权'
                : 'API 通道'}
          </span>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <strong className="text-base">
            {active.source === 'unconfigured' ? '尚未选择外部模型' : active.model_name}
          </strong>
          {active.source !== 'unconfigured' && (
            <span className="badge blue">思考深度: {active.reasoning_effort || 'medium'}</span>
          )}
        </div>
        <p className="muted mt-1 text-xs">
          支持直接浏览器登录 ChatGPT 授权账号，同时保留多个 API 密钥；在讲堂与星图底部随时一键切换。
        </p>
        {runtimeInfo && (
          <div className="mt-3 pt-2.5 border-t border-[var(--line)] flex items-center justify-between gap-2 flex-wrap text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[var(--ink)] font-medium">
              {runtimeInfo.mode === 'tauri_desktop' ? (
                <ShieldCheck size={13} className="text-[#2D6A5B]" />
              ) : (
                <Monitor size={13} className="text-[var(--muted)]" />
              )}
              {runtimeInfo.mode === 'tauri_desktop'
                ? `Orrery Desktop v${runtimeInfo.app_version} · ${runtimeInfo.keychain_backend}`
                : 'Web / PWA 运行模式 · 支持 desktop/ 一键构建 Tauri 轻量桌面端'}
            </span>
            <span className="muted font-mono">{runtimeInfo.platform}</span>
          </div>
        )}
      </div>

      {/* SECTION 1: SUBSCRIPTIONS (LearnHarness-Style Direct Browser OAuth) */}
      {sub && (
        <section className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            SUBSCRIPTIONS · 直接授权订阅
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="row">
                <Sparkles size={16} className="text-[var(--teal)]" />
                <strong>ChatGPT</strong>
                {activeOAuth ? (
                  <select
                    className="field !py-1 !px-2.5 text-xs"
                    aria-label="切换已授权 ChatGPT 账号"
                    value={String(activeOAuth.id)}
                    onChange={(e) => {
                      if (e.target.value === 'add') setShowChatGPTModal(true)
                      else void selectChatGPTAccount(Number(e.target.value))
                    }}
                  >
                    {oauthAccounts.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.email} ({a.plan_type.toUpperCase()})
                      </option>
                    ))}
                    <option value="add">+ 添加另一个账号…</option>
                  </select>
                ) : (
                  <span className="badge">未授权</span>
                )}
              </div>
              <div className="row">
                {activeOAuth && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="同步 OpenAI 订阅模型目录"
                    disabled={!!busy}
                    onClick={() => void refreshChatGPTModels()}
                  >
                    <RefreshCw size={14} className={busy === 'refresh_oauth' ? 'animate-spin' : ''} />
                  </button>
                )}
                <button
                  type="button"
                  className={activeOAuth ? 'btn text-xs' : 'btn primary text-xs'}
                  onClick={() => setShowChatGPTModal(true)}
                >
                  {activeOAuth ? 'Manage...' : 'Connect ChatGPT'}
                </button>
              </div>
            </div>

            <p className="muted text-xs leading-5">{sub.notes}</p>

            {activeOAuth && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {sub.models.map((m) => {
                    const isCur =
                      active.source !== 'unconfigured' &&
                      active.provider === 'chatgpt_oauth' &&
                      active.model_name === m.id
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!!busy}
                        className={isCur ? 'badge teal' : 'badge'}
                        onClick={() => void activateModel('chatgpt_oauth', m.id)}
                      >
                        {isCur && <Check size={12} />}
                        {m.id}
                      </button>
                    )
                  })}
                </div>
                <div className="row justify-between pt-1">
                  <button
                    type="button"
                    className="btn text-xs"
                    disabled={!!busy}
                    onClick={() =>
                      void testProvider(
                        'chatgpt_oauth',
                        active.provider === 'chatgpt_oauth' ? active.model_name : sub.models[0]?.id || 'gpt-6.3-astra',
                      )
                    }
                  >
                    <Activity size={14} />
                    {busy === 'test:chatgpt_oauth' ? '正在测试授权连接…' : '测试 ChatGPT 授权连通性'}
                  </button>
                  <span className="muted text-xs">直接 HTTPS 流式通信 · 无需 CLI</span>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* SECTION 2: MODEL API KEYS (Multi-Provider Vault) */}
      <section className="space-y-2.5">
        <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
          MODEL API KEYS · 多源 API 与中转站库
        </div>
        <div className="space-y-2">
          {catalog.api_providers.map((p) => {
            const isEditing = editingId === p.id
            const isCurProvider = active.source !== 'unconfigured' && active.provider === p.id
            return (
              <div
                key={p.id}
                className={
                  'rounded-xl border p-3.5 transition-colors ' +
                  (isCurProvider
                    ? 'border-[var(--blue)] bg-[var(--soft)]'
                    : 'border-[var(--line)] bg-[var(--surface-2)]')
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="row">
                      <KeyRound size={14} className={p.configured ? 'text-[var(--teal)]' : 'text-[var(--muted)]'} />
                      <strong className="text-sm truncate">{p.name.split('（')[0]}</strong>
                      {p.configured && <span className="badge teal">已接入</span>}
                    </div>
                    <div className="muted mt-0.5 text-xs font-mono truncate">
                      {p.masked_api_key ? `${p.masked_api_key} · ` : ''}
                      {p.models.length} 个模型
                    </div>
                  </div>
                  <div className="row shrink-0">
                    {p.configured && (
                      <button
                        type="button"
                        className="icon-btn"
                        title="同步远程 /models 列表"
                        disabled={!!busy}
                        onClick={() => void fetchRemote(p.id)}
                      >
                        <RefreshCw size={14} className={busy === 'fetch:' + p.id ? 'animate-spin' : ''} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn text-xs"
                      onClick={() => (isEditing ? setEditingId(null) : openEditor(p))}
                    >
                      {isEditing ? '收起' : p.configured ? '管理' : '接入'}
                    </button>
                  </div>
                </div>

                {p.configured && !isEditing && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {p.models.slice(0, 6).map((m) => {
                      const isActiveModel = isCurProvider && active.model_name === m
                      return (
                        <button
                          key={m}
                          type="button"
                          disabled={!!busy}
                          className={isActiveModel ? 'badge blue' : 'badge'}
                          onClick={() => void activateModel(p.id, m)}
                        >
                          {isActiveModel && <Check size={12} />}
                          {m}
                        </button>
                      )
                    })}
                  </div>
                )}

                {isEditing && (
                  <div className="mt-3 space-y-3 border-t border-[var(--line)] pt-3">
                    <p className="muted text-xs">{p.notes}</p>
                    <label className="grid gap-1 text-xs">
                      接口地址（Base URL，可填官方或任意兼容中转站）
                      <input
                        className="field"
                        type="url"
                        value={baseUrl}
                        placeholder="https://api.openai.com/v1"
                        onChange={(e) => setBaseUrl(e.target.value)}
                      />
                    </label>
                    {p.requires_api_key && (
                      <label className="grid gap-1 text-xs">
                        API Key
                        <input
                          className="field"
                          type="password"
                          autoComplete="new-password"
                          value={apiKey}
                          placeholder={p.masked_api_key ? `已保存 ${p.masked_api_key}，留空沿用` : '输入 sk-... 密钥'}
                          onChange={(e) => setApiKey(e.target.value)}
                        />
                      </label>
                    )}
                    <label className="grid gap-1 text-xs">
                      默认 / 自定义模型 ID
                      <input
                        className="field"
                        value={customModel}
                        placeholder={p.models[0] || '如 gpt-5 / deepseek-reasoner'}
                        onChange={(e) => setCustomModel(e.target.value)}
                      />
                    </label>
                    <div className="row justify-between pt-1">
                      <div className="row">
                        <button
                          type="button"
                          className="btn text-xs"
                          disabled={!!busy}
                          onClick={() =>
                            void testProvider(
                              p.id,
                              customModel.trim() || p.models[0] || 'gpt-4o-mini',
                              baseUrl.trim(),
                              apiKey.trim(),
                            )
                          }
                        >
                          <Activity size={13} />
                          测试
                        </button>
                        {p.configured && (
                          <button
                            type="button"
                            className="btn ghost text-xs text-[var(--rose)]"
                            disabled={!!busy}
                            onClick={() => void removeProvider(p.id)}
                          >
                            <Trash2 size={13} />
                            移除
                          </button>
                        )}
                      </div>
                      <div className="row">
                        <button
                          type="button"
                          className="btn text-xs"
                          disabled={!!busy}
                          onClick={() => void saveProvider(p, false)}
                        >
                          仅保存密钥
                        </button>
                        <button
                          type="button"
                          className="btn primary text-xs"
                          disabled={!!busy}
                          onClick={() => void saveProvider(p, true)}
                        >
                          <Check size={13} />
                          保存并启用
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {err && <ErrorNotice error={err} />}
      {testRes && (
        <div
          className={
            'rounded-lg p-3 text-sm ' +
            (testRes.ok ? 'bg-[var(--mint)] text-[var(--teal)]' : 'bg-[var(--alert)] text-[var(--rose)]')
          }
        >
          <div className="flex items-center gap-2 font-medium">
            {testRes.ok ? <CircleCheck size={16} /> : <CircleAlert size={16} />}
            {testRes.ok ? '连接成功' : '连接失败'}（{testRes.model_name}）
            <span className="ml-auto tabular-nums">{testRes.latency_ms} ms</span>
          </div>
          <p className="mt-1 break-words text-xs leading-relaxed">{testRes.message}</p>
        </div>
      )}

      {active.source === 'user_byok' && (
        <button type="button" className="btn ghost self-start text-xs" disabled={!!busy} onClick={() => void resetActive()}>
          <RotateCcw size={14} />
          切换回内置演示引擎
        </button>
      )}

      {showChatGPTModal && (
        <ChatGPTOAuthModal
          accounts={oauthAccounts}
          activeAccount={activeOAuth}
          onClose={() => setShowChatGPTModal(false)}
          onSuccess={() => {
            setShowChatGPTModal(false)
            reload()
          }}
        />
      )}
    </div>
  )
}
