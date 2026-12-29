import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Activity,
  ArrowRight,
  Atom,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  ExternalLink,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  MapPin,
  RefreshCw,
  RotateCcw,
  Sigma,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { api, errorMessage } from './api'
import {
  deleteKeychainSecret,
  isTauriDesktop,
  saveKeychainSecret,
} from './desktopBridge'
import {
  EASE_OUT_FAST,
  SearchCombobox,
  SegmentedControl,
  SelectField,
  SpatialDrawer,
  TactileButton,
  confirmAction,
  type SearchComboboxOption,
  type SegmentedControlOption,
  type SelectFieldOption,
} from './design'
import type {
  LLMConfigOut,
  LLMTestRequest,
  LLMTestResponse,
  ProvinceOut,
  UserOut,
  UserProfileUpdate,
} from './types'
import type { ChatGPTAccountInfo, LLMCatalog } from './ModelSwitcher'
import { ErrorNotice, Loading, useLoad, useWorkspace } from './ui'
import { MathText } from './MathText'

type Close = { onClose: () => void }
type Grade = '高一' | '高二' | '高三'
type ReasoningEffort = 'low' | 'medium' | 'high'
type DrawerView =
  | { kind: 'root' }
  | { kind: 'chatgpt' }
  | { kind: 'provider'; providerId: string }

const GRADES: readonly Grade[] = ['高一', '高二', '高三']
const GRADE_OPTIONS: ReadonlyArray<SegmentedControlOption<Grade>> = [
  { value: '高一', label: '高一' },
  { value: '高二', label: '高二' },
  { value: '高三', label: '高三' },
]

const EFFORT_OPTIONS: ReadonlyArray<SegmentedControlOption<ReasoningEffort>> = [
  { value: 'low', label: '快速' },
  { value: 'medium', label: '标准' },
  { value: 'high', label: '深度' },
]

const EFFORT_LABEL: Record<string, string> = {
  low: '快速',
  medium: '标准',
  high: '深度',
}

const KNOWN_REGIONS = ['新课标 I 卷', '新课标 II 卷', '自主命题'] as const

const SUBJECTS = [
  { key: 'math', name: '数学', Icon: Sigma, accent: 'var(--indigo)' },
  { key: 'physics', name: '物理', Icon: Atom, accent: 'var(--emerald)' },
  { key: 'chemistry', name: '化学', Icon: FlaskConical, accent: 'var(--brass)' },
] as const

const PROVIDER_SUMMARY: Record<string, string> = {
  deepseek: '国内直连稳定，数理化推理表现均衡，支持 DeepSeek V3 与 R1 系列。',
  qwen: '阿里云百炼接口，国内访问稳定，支持通义千问全系模型。',
  zhipu: '智谱开放平台接口，国内直连，支持 GLM-4 系列模型。',
  openai: 'OpenAI 官方接口，也可填写兼容转发地址以接入 GPT 与推理系列。',
  gemini: 'Google Gemini 兼容接口，支持超长上下文与多模态识图。',
  ollama: '连接本机运行的 Ollama 服务，支持离线使用开源模型。',
  custom: '支持 OpenRouter、硅基流动、自建服务或任意 OpenAI 兼容端点。',
}

function shortProviderName(raw: string): string {
  return raw.split(/[（(]/)[0]?.trim() || raw
}

function normalizeEffort(raw?: string | null): ReasoningEffort {
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw
  return 'medium'
}

function buildProvinceOptions(
  provinces: ProvinceOut[],
  includeAll: boolean,
): SearchComboboxOption[] {
  const options: SearchComboboxOption[] = []
  if (includeAll) {
    options.push({
      value: 'ALL',
      label: '全国通用（综合复习）',
      hint: '不限定单一省份，兼顾全国考纲重点',
      keywords: ['ALL', '全国', '通用', '综合'],
    })
  }
  const nonAll = provinces.filter((p) => p.code !== 'ALL')
  const matched = new Set<string>()
  for (const region of KNOWN_REGIONS) {
    for (const p of nonAll) {
      if (p.exam_region === region) {
        matched.add(p.code)
        options.push({
          value: p.code,
          label: p.name,
          group: region,
          hint: p.exam_mode,
          keywords: [p.code, p.name, region, p.exam_mode],
        })
      }
    }
  }
  for (const p of nonAll) {
    if (!matched.has(p.code)) {
      options.push({
        value: p.code,
        label: p.name,
        group: '其他考区',
        hint: p.exam_mode,
        keywords: [p.code, p.name, p.exam_region ?? '', p.exam_mode],
      })
    }
  }
  return options
}

export function ProvinceSettings({
  onClose,
  onSaved,
}: Close & { onSaved: (user: UserOut) => void }) {
  const { user, provinces, navigate } = useWorkspace()
  const [code, setCode] = useState(user.province_code)
  const teacher = user.role === 'teacher'
  const [grade, setGrade] = useState<Grade>(
    () => GRADES.find((g) => g === user.grade) ?? '高三',
  )
  const profile = useLoad(
    async () =>
      (await api.get<ProvinceOut>('/api/provinces/' + encodeURIComponent(code))).data,
    [code],
  )
  const region =
    profile.data?.code === code
      ? profile.data
      : provinces.find((p) => p.code === code)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const provinceOptions = useMemo(
    () => buildProvinceOptions(provinces, true),
    [provinces],
  )

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving || !region) return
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
    <SpatialDrawer
      open
      onOpenChange={(next) => {
        if (!next && !saving) onClose()
      }}
      direction="right"
      title={teacher ? '考区考情' : '考区与年级'}
      description={
        teacher
          ? '切换教研参考考区以同步命题结构与教材版本'
          : '按省份与年级匹配考纲和教材版本'
      }
      className="orrery-drawer-content--legacy"
      footer={
        <>
          <TactileButton
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </TactileButton>
          <TactileButton
            type="submit"
            form="orrery-province-settings-form"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!region}
            iconLeft={<Check size={15} />}
          >
            {saving ? '保存中…' : '保存设置'}
          </TactileButton>
        </>
      }
    >
      <form
        id="orrery-province-settings-form"
        onSubmit={save}
        className="space-y-5"
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="orrery-province-combobox"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              目标考区
            </label>
            <SearchCombobox
              id="orrery-province-combobox"
              ariaLabel="目标考区"
              value={code}
              onChange={setCode}
              options={provinceOptions}
              disabled={saving}
              placeholder="选择目标考区"
              searchPlaceholder="搜索省份、卷区或简码…"
              emptyText="未找到匹配考区"
            />
          </div>

          {!teacher && (
            <div className="space-y-1.5">
              <span className="block text-caption font-medium text-[var(--ink-2)]">
                当前年级
              </span>
              <SegmentedControl
                ariaLabel="当前年级"
                options={GRADE_OPTIONS}
                value={grade}
                onChange={(next) => {
                  if (!saving) setGrade(next)
                }}
                tone="indigo"
                size="md"
                fullWidth
                layoutId="orrery-settings-grade"
              />
            </div>
          )}
        </div>

        {profile.error && (
          <ErrorNotice error={profile.error} retry={profile.reload} />
        )}
        {profile.loading && !region && <Loading />}

        {region && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="badge blue">{region.exam_region || '全国通用'}</span>
                <button
                  type="button"
                  className="link text-caption"
                  onClick={() => {
                    onClose()
                    navigate(teacher ? '/teacher/provinces' : '/provinces')
                  }}
                >
                  对比全国 31 省考情
                  <ArrowRight size={13} />
                </button>
              </div>
              <p className="flex items-start gap-2 text-sm font-semibold text-[var(--ink)]">
                <MapPin
                  size={16}
                  className="mt-0.5 shrink-0 text-[var(--indigo)]"
                />
                <span>{region.exam_mode}</span>
              </p>
              <p className="flex items-start gap-2 text-caption leading-relaxed text-[var(--muted)]">
                <BookOpen size={15} className="mt-0.5 shrink-0" />
                <span>{region.textbook_version}</span>
              </p>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] divide-y divide-[var(--line)]">
              {SUBJECTS.map(({ key, name, Icon, accent }) => {
                const styleText =
                  region[
                    (key + '_style') as
                      | 'math_style'
                      | 'physics_style'
                      | 'chemistry_style'
                  ]
                const topics = region.high_freq_topics[key] ?? []
                return (
                  <section key={key} className="p-3.5 space-y-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                      <Icon size={15} style={{ color: accent }} />
                      {name}
                    </h3>
                    <p className="text-caption leading-6 text-[var(--ink-2)]">
                      <MathText text={styleText} />
                    </p>
                    {topics.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {topics.map((topic) => (
                          <span key={topic} className="badge text-caption">
                            <MathText text={topic} />
                          </span>
                        ))}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          </div>
        )}

        {error && <ErrorNotice error={error} />}
      </form>
    </SpatialDrawer>
  )
}

export function ModelSettings({ onClose }: Close) {
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<LLMCatalog>('/api/llm/catalog')).data,
    [],
  )

  return (
    <SpatialDrawer
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      direction="right"
      title="模型与连接设置"
      description="管理订阅直连、自定义接口与思考深度"
      className="orrery-drawer-content--legacy"
    >
      {loading && !data ? (
        <Loading />
      ) : error && !data ? (
        <ErrorNotice error={error} retry={reload} />
      ) : data ? (
        <ModelSettingsContent catalog={data} reload={reload} />
      ) : (
        <ErrorNotice error="暂无模型目录" retry={reload} />
      )}
    </SpatialDrawer>
  )
}

function TestResultCard({ res }: { res: LLMTestResponse }) {
  return (
    <div
      className="rounded-xl border p-3.5 text-caption space-y-1.5"
      style={{
        background: res.ok ? 'var(--emerald-soft)' : 'var(--crimson-soft)',
        borderColor: res.ok
          ? 'color-mix(in srgb, var(--emerald) 30%, transparent)'
          : 'color-mix(in srgb, var(--crimson) 30%, transparent)',
        color: res.ok ? 'var(--emerald)' : 'var(--crimson)',
      }}
    >
      <div className="flex items-center gap-2 font-semibold">
        {res.ok ? <CircleCheck size={15} /> : <CircleAlert size={15} />}
        <span>
          {res.ok ? '连通性测试通过' : '连通性测试失败'} · {res.model_name}
        </span>
        <span className="ml-auto font-mono orrery-tabular">{res.latency_ms} ms</span>
      </div>
      <p className="break-words leading-relaxed opacity-90">{res.message}</p>
    </div>
  )
}

function ModelSettingsContent({
  catalog,
  reload,
}: {
  catalog: LLMCatalog
  reload: () => void
}) {
  const { notify } = useWorkspace()
  const [view, setView] = useState<DrawerView>({ kind: 'root' })
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [testRes, setTestRes] = useState<LLMTestResponse | null>(null)

  // Provider editor state
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [customModel, setCustomModel] = useState('')

  // ChatGPT OAuth sub-view state
  const active = catalog.active
  const sub = catalog.subscriptions[0]
  const oauthAccounts = sub?.accounts ?? []
  const activeOAuth = sub?.active_account ?? null

  const [selectedOAuthVal, setSelectedOAuthVal] = useState<string>(
    activeOAuth ? String(activeOAuth.id) : 'add',
  )
  const [allowBg, setAllowBg] = useState<boolean>(
    activeOAuth?.allow_background ?? false,
  )
  const [pendingSession, setPendingSession] = useState<{
    session_id: string
    auth_url: string
    loopback_ready: boolean
  } | null>(null)
  const [manualUrl, setManualUrl] = useState('')
  const [showManual, setShowManual] = useState(false)

  // Keep selected OAuth account synchronized when catalog refreshes
  useEffect(() => {
    if (selectedOAuthVal === 'add') {
      if (activeOAuth && oauthAccounts.length > 0 && view.kind === 'root') {
        setSelectedOAuthVal(String(activeOAuth.id))
        setAllowBg(activeOAuth.allow_background)
      }
      return
    }
    const found = oauthAccounts.find((a) => String(a.id) === selectedOAuthVal)
    if (!found) {
      if (activeOAuth) {
        setSelectedOAuthVal(String(activeOAuth.id))
        setAllowBg(activeOAuth.allow_background)
      } else {
        setSelectedOAuthVal('add')
      }
    }
  }, [activeOAuth, oauthAccounts, selectedOAuthVal, view.kind])

  // Poll pending browser OAuth session with bounded error handling
  useEffect(() => {
    if (!pendingSession) return
    let alive = true
    let consecutiveErrors = 0
    const timer = window.setInterval(async () => {
      try {
        const { data } = await api.get<{
          status: 'pending' | 'succeeded' | 'failed' | 'expired'
          account?: ChatGPTAccountInfo
          error?: string
        }>(
          '/api/oauth/chatgpt/status/' +
            encodeURIComponent(pendingSession.session_id),
        )
        if (!alive) return
        consecutiveErrors = 0
        if (data.status === 'succeeded' && data.account) {
          window.clearInterval(timer)
          setPendingSession(null)
          setManualUrl('')
          setShowManual(false)
          setSelectedOAuthVal(String(data.account.id))
          setAllowBg(data.account.allow_background)
          notify(`已连接 ChatGPT 账号：${data.account.email}`)
          reload()
        } else if (data.status === 'failed' || data.status === 'expired') {
          window.clearInterval(timer)
          setPendingSession(null)
          setErr(data.error || 'ChatGPT 浏览器授权未完成，请重试。')
        }
      } catch (e) {
        if (!alive) return
        consecutiveErrors += 1
        const statusCode = (e as { response?: { status?: number } })?.response?.status
        const isTerminal =
          statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 410
        if (isTerminal || consecutiveErrors >= 5) {
          window.clearInterval(timer)
          setPendingSession(null)
          setErr(
            isTerminal
              ? '授权会话已失效或无法验证，请重新点击下方按钮发起 ChatGPT 授权。'
              : `授权状态查询多次失败（${errorMessage(e)}），已停止轮询。请检查网络后重试。`,
          )
        }
      }
    }, 1500)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [pendingSession, notify, reload])

  const effort = normalizeEffort(active.reasoning_effort)
  const selectedOAuthAccount =
    oauthAccounts.find((a) => String(a.id) === selectedOAuthVal) ?? null
  const editingProvider =
    view.kind === 'provider'
      ? catalog.api_providers.find((p) => p.id === view.providerId) ?? null
      : null

  function goRoot() {
    setView({ kind: 'root' })
    setErr('')
    setTestRes(null)
    setShowKey(false)
  }

  function openChatGPTView() {
    setErr('')
    setTestRes(null)
    setSelectedOAuthVal(activeOAuth ? String(activeOAuth.id) : 'add')
    setAllowBg(activeOAuth?.allow_background ?? false)
    setView({ kind: 'chatgpt' })
  }

  function openProviderView(p: LLMCatalog['api_providers'][number]) {
    setBaseUrl(p.base_url || '')
    setApiKey('')
    setShowKey(false)
    setCustomModel(
      active.provider === p.id && active.model_name
        ? active.model_name
        : p.models[0] || '',
    )
    setTestRes(null)
    setErr('')
    setView({ kind: 'provider', providerId: p.id })
  }

  async function activateModel(
    provider: string,
    modelName: string,
    nextEffort: ReasoningEffort = effort,
  ) {
    setBusy('switch')
    setErr('')
    try {
      await api.post<LLMConfigOut>('/api/llm/switch', {
        provider,
        model_name: modelName,
        reasoning_effort: nextEffort,
      })
      notify(`已将 ${modelName} 设为当前默认`)
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function updateEffort(nextEffort: ReasoningEffort) {
    if (active.source === 'unconfigured' || nextEffort === effort || busy) return
    setBusy('effort')
    setErr('')
    try {
      await api.post<LLMConfigOut>('/api/llm/switch', {
        provider: active.provider,
        model_name: active.model_name,
        reasoning_effort: nextEffort,
      })
      notify(`默认思考深度已调整为「${EFFORT_LABEL[nextEffort]}」`)
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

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
      setManualUrl('')
      setShowManual(false)
      setSelectedOAuthVal(String(data.account.id))
      notify(`已连接 ChatGPT 账号：${data.account.email}`)
      reload()
    } catch (ex) {
      setErr(errorMessage(ex))
    } finally {
      setBusy('')
    }
  }

  async function selectChatGPTAccount(accountId: number) {
    setBusy('acct')
    setErr('')
    try {
      await api.post(`/api/oauth/chatgpt/accounts/${accountId}/select`)
      notify('已切换当前 ChatGPT 账号')
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function toggleBackground(next: boolean) {
    const prev = allowBg
    setAllowBg(next)
    setErr('')
    if (selectedOAuthAccount) {
      try {
        await api.patch(`/api/oauth/chatgpt/accounts/${selectedOAuthAccount.id}`, {
          allow_background: next,
        })
      } catch (e) {
        setAllowBg(prev)
        const msg = errorMessage(e)
        setErr(msg)
        notify(msg, 'error')
      }
    }
  }

  async function removeChatGPTAccount(account: ChatGPTAccountInfo) {
    const ok = await confirmAction({
      title: '断开此 ChatGPT 账号？',
      description: `将移除 ${account.email} 的本机授权凭据，后续可随时重新连接。`,
      confirmLabel: '确认断开',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!ok) return
    setBusy('delete_oauth')
    setErr('')
    try {
      await api.delete(`/api/oauth/chatgpt/accounts/${account.id}`)
      notify('已断开该 ChatGPT 账号')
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
      notify('已同步最新订阅模型目录')
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function saveProvider(
    provider: LLMCatalog['api_providers'][number],
    activate: boolean,
  ) {
    setBusy(activate ? 'save_activate' : 'save')
    setErr('')
    setTestRes(null)
    const shortName = shortProviderName(provider.name)
    const trimmedModel = customModel.trim()
    const extraCustom = Array.isArray((provider as { custom_models?: unknown }).custom_models)
      ? ((provider as { custom_models?: string[] }).custom_models ?? [])
      : []
    const existingModels = [...extraCustom, ...(Array.isArray(provider.models) ? provider.models : [])]
      .map((m) => (typeof m === 'string' ? m.trim() : ''))
      .filter(Boolean)
    const mergedCustomModels = Array.from(
      new Set([...(trimmedModel ? [trimmedModel] : []), ...existingModels]),
    )
    try {
      await api.put('/api/llm/credentials/' + provider.id, {
        base_url: baseUrl.trim() || undefined,
        api_key: apiKey.trim() || undefined,
        custom_models: mergedCustomModels,
        activate,
        model_name: trimmedModel || existingModels[0] || undefined,
      })
      if (isTauriDesktop() && apiKey.trim()) {
        await saveKeychainSecret(provider.id, apiKey.trim())
      }
      notify(
        activate ? `已保存并将 ${shortName} 设为当前默认` : `已保存 ${shortName} 配置`,
      )
      setApiKey('')
      reload()
      if (activate) goRoot()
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
      const { data } = await api.post<{ count: number }>(
        `/api/llm/credentials/${providerId}/fetch-models`,
      )
      notify(`已同步 ${data.count} 个可用模型`)
      reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function testProvider(
    providerId: string,
    modelName: string,
    base?: string,
    key?: string,
  ) {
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

  async function removeProvider(provider: LLMCatalog['api_providers'][number]) {
    const shortName = shortProviderName(provider.name)
    const ok = await confirmAction({
      title: `移除 ${shortName} 密钥？`,
      description: '已保存的接口地址与密钥将从本机配置中清除，不会影响其他模型通道。',
      confirmLabel: '移除密钥',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!ok) return
    setBusy('del:' + provider.id)
    setErr('')
    try {
      await api.delete('/api/llm/credentials/' + provider.id)
      if (isTauriDesktop()) {
        await deleteKeychainSecret(provider.id)
      }
      notify(`已移除 ${shortName} 密钥`)
      reload()
      goRoot()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy('')
    }
  }

  async function resetActive() {
    setBusy('reset')
    setErr('')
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

  const rootOAuthAccountOptions: SelectFieldOption[] = useMemo(
    () => [
      ...oauthAccounts.map((a) => ({
        value: String(a.id),
        label: a.email,
        hint: `${a.plan_type.toUpperCase()}${a.is_active ? ' · 当前账号' : ''}`,
      })),
      {
        value: 'manage',
        label: '管理或添加其他账号…',
      },
    ],
    [oauthAccounts],
  )

  const subViewOAuthOptions: SelectFieldOption[] = useMemo(
    () => [
      ...oauthAccounts.map((a) => ({
        value: String(a.id),
        label: a.email,
        hint: `${a.plan_type.toUpperCase()}${a.is_active ? ' · 当前生效' : ''}`,
      })),
      {
        value: 'add',
        label: '连接新的 ChatGPT 账号',
        hint: '通过浏览器授权绑定其他账号或工作区',
      },
    ],
    [oauthAccounts],
  )

  const configuredApiCount = catalog.api_providers.filter((p) => p.configured).length

  const activeProviderLabel =
    active.source === 'unconfigured'
      ? '内置演示引擎'
      : active.provider === 'chatgpt_oauth'
        ? activeOAuth
          ? `ChatGPT · ${activeOAuth.email}`
          : 'ChatGPT 订阅'
        : shortProviderName(
            catalog.api_providers.find((p) => p.id === active.provider)?.name ??
              active.provider,
          )

  const viewKey =
    view.kind === 'provider' ? `provider:${view.providerId}` : view.kind

  return (
    <AnimatePresence mode="wait" initial={false}>
      {view.kind === 'root' && (
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -10 }}
          transition={EASE_OUT_FAST}
          className="space-y-6"
        >
          {/* Current Default Model Summary */}
          <section className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-medium text-[var(--muted)]">
                当前默认模型
              </span>
              <span
                className={
                  active.source === 'unconfigured' ? 'badge' : 'badge teal'
                }
              >
                {active.source === 'unconfigured'
                  ? '内置演示'
                  : active.provider === 'chatgpt_oauth'
                    ? '订阅直连'
                    : '自定义接口'}
              </span>
            </div>

            <div className="space-y-0.5">
              <div
                className="text-base font-semibold text-[var(--ink)] break-words"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                {active.source === 'unconfigured'
                  ? '尚未配置外部模型'
                  : active.model_name}
              </div>
              <div className="text-caption text-[var(--muted)]">
                {active.source === 'unconfigured'
                  ? '当前由内置演示引擎提供基础示例，连接外部模型后即可启用完整推导与识图能力。'
                  : activeProviderLabel}
              </div>
            </div>

            {active.source !== 'unconfigured' && (
              <div className="pt-2.5 border-t border-[var(--line)] flex items-center justify-between gap-3 flex-wrap">
                <span className="text-caption font-medium text-[var(--ink-2)]">
                  默认思考深度
                </span>
                <SegmentedControl
                  ariaLabel="默认思考深度"
                  options={EFFORT_OPTIONS}
                  value={effort}
                  onChange={(next) => void updateEffort(next)}
                  size="xs"
                  tone="indigo"
                  layoutId="orrery-settings-effort"
                />
              </div>
            )}
          </section>

          {/* 订阅直连 */}
          {sub && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <h3 className="flex items-baseline gap-2 text-sm font-semibold text-[var(--ink)]">
                  <span>订阅直连</span>
                </h3>
                <span className="text-caption text-[var(--muted)]">
                  {activeOAuth ? `已连接 ${oauthAccounts.length} 个账号` : '未连接'}
                </span>
              </div>

              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--line)]"
                        style={{
                          background: activeOAuth
                            ? 'var(--emerald-soft)'
                            : 'var(--surface-2)',
                          color: activeOAuth ? 'var(--emerald)' : 'var(--muted)',
                        }}
                      >
                        <SlidersHorizontal size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <strong className="text-sm text-[var(--ink)]">
                            ChatGPT
                          </strong>
                          <span
                            className={activeOAuth ? 'badge teal' : 'badge'}
                          >
                            {activeOAuth ? '已连接' : '未连接'}
                          </span>
                        </div>
                        <p className="text-caption text-[var(--muted)] truncate">
                          {activeOAuth
                            ? `${activeOAuth.email} · ${activeOAuth.plan_type.toUpperCase()}`
                            : '点击「连接 ChatGPT 账号」在浏览器完成登录授权'}
                        </p>
                      </div>
                    </div>

                    {activeOAuth ? (
                      <TactileButton
                        variant="outline"
                        size="xs"
                        iconRight={<ChevronRight size={14} />}
                        onClick={openChatGPTView}
                      >
                        ChatGPT 订阅管理
                      </TactileButton>
                    ) : (
                      <TactileButton
                        variant="primary"
                        size="xs"
                        iconRight={<ChevronRight size={14} />}
                        onClick={openChatGPTView}
                      >
                        连接 ChatGPT 账号
                      </TactileButton>
                    )}
                  </div>

                  {activeOAuth && (
                    <>
                      {oauthAccounts.length > 1 && (
                        <SelectField
                          ariaLabel="切换已连接 ChatGPT 账号"
                          size="sm"
                          value={String(activeOAuth.id)}
                          options={rootOAuthAccountOptions}
                          disabled={!!busy}
                          onChange={(val) => {
                            if (val === 'manage') openChatGPTView()
                            else void selectChatGPTAccount(Number(val))
                          }}
                        />
                      )}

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
                              title={
                                isCur
                                  ? '当前默认模型'
                                  : `将 ${m.id} 设为当前默认`
                              }
                              className={
                                (isCur ? 'badge blue' : 'badge') +
                                ' cursor-pointer hover:border-[var(--indigo)] transition-colors'
                              }
                              onClick={() =>
                                void activateModel('chatgpt_oauth', m.id)
                              }
                            >
                              {isCur && <Check size={12} />}
                              {m.id}
                            </button>
                          )
                        })}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          loading={busy === 'test:chatgpt_oauth'}
                          disabled={!!busy && busy !== 'test:chatgpt_oauth'}
                          iconLeft={<Activity size={13} />}
                          onClick={() =>
                            void testProvider(
                              'chatgpt_oauth',
                              active.provider === 'chatgpt_oauth'
                                ? active.model_name
                                : sub.models[0]?.id || 'gpt-6.3-astra',
                            )
                          }
                        >
                          测试连通性
                        </TactileButton>
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          disabled={!!busy}
                          iconLeft={
                            <RefreshCw
                              size={13}
                              className={
                                busy === 'refresh_oauth' ? 'animate-spin' : ''
                              }
                            />
                          }
                          onClick={() => void refreshChatGPTModels()}
                        >
                          同步目录
                        </TactileButton>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 自定义接口 */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <h3 className="flex items-baseline gap-2 text-sm font-semibold text-[var(--ink)]">
                <span>自定义接口</span>
              </h3>
              <span className="text-caption text-[var(--muted)] orrery-tabular">
                {`${configuredApiCount} / ${catalog.api_providers.length} 已配置`}
              </span>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] divide-y divide-[var(--line)] overflow-hidden">
              {catalog.api_providers.map((p) => {
                const isCurProvider =
                  active.source !== 'unconfigured' && active.provider === p.id
                const shortName = shortProviderName(p.name)
                const metaText = p.masked_api_key
                  ? `${p.masked_api_key} · ${p.models.length} 个模型`
                  : `${p.models.length} 个模型`

                return (
                  <div
                    key={p.id}
                    className="transition-colors"
                    style={{
                      background: isCurProvider ? 'var(--indigo-wash)' : undefined,
                    }}
                  >
                    <button
                      type="button"
                      className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--surface-2)]/60 transition-colors cursor-pointer"
                      onClick={() => openProviderView(p)}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <KeyRound
                          size={15}
                          className="shrink-0"
                          style={{
                            color: isCurProvider
                              ? 'var(--indigo)'
                              : p.configured
                                ? 'var(--emerald)'
                                : 'var(--muted)',
                          }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium text-[var(--ink)] truncate">
                              {shortName}
                            </span>
                            {isCurProvider ? (
                              <span className="badge blue">当前默认</span>
                            ) : p.configured ? (
                              <span className="badge teal">已配置</span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-caption font-mono text-[var(--muted)] truncate orrery-tabular">
                            {metaText}
                          </div>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 shrink-0 text-caption text-[var(--muted)]">
                        {p.configured ? '编辑接口' : '配置'}
                        <ChevronRight size={14} />
                      </span>
                    </button>

                    {p.configured && p.models.length > 0 && (
                      <div className="px-4 pb-3 -mt-1 flex flex-wrap items-center gap-1.5">
                        {p.models.slice(0, 4).map((m) => {
                          const isActiveModel =
                            isCurProvider && active.model_name === m
                          return (
                            <button
                              key={m}
                              type="button"
                              disabled={!!busy}
                              title={
                                isActiveModel
                                  ? '当前默认模型'
                                  : `将 ${m} 设为当前默认`
                              }
                              className={
                                (isActiveModel ? 'badge blue' : 'badge') +
                                ' cursor-pointer hover:border-[var(--indigo)] transition-colors'
                              }
                              onClick={() => void activateModel(p.id, m)}
                            >
                              {isActiveModel && <Check size={11} />}
                              {m}
                            </button>
                          )
                        })}
                        {p.models.length > 4 && (
                          <button
                            type="button"
                            className="text-caption text-[var(--muted)] hover:text-[var(--indigo)] px-1.5 py-0.5 cursor-pointer"
                            onClick={() => openProviderView(p)}
                          >
                            +{p.models.length - 4} 更多
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          {err && <ErrorNotice error={err} />}
          {testRes && <TestResultCard res={testRes} />}

          {active.source === 'user_byok' && (
            <div className="pt-2 border-t border-[var(--line)]">
              <TactileButton
                variant="ghost"
                size="xs"
                disabled={!!busy}
                loading={busy === 'reset'}
                iconLeft={<RotateCcw size={13} />}
                onClick={() => void resetActive()}
              >
                恢复内置演示引擎
              </TactileButton>
            </div>
          )}
        </motion.div>
      )}

      {view.kind === 'chatgpt' && (
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 16 }}
          transition={EASE_OUT_FAST}
          className="space-y-5"
        >
          {/* Hierarchical Sub-View Header */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <TactileButton
              variant="ghost"
              size="xs"
              iconLeft={<ChevronLeft size={15} />}
              onClick={goRoot}
            >
              返回设置
            </TactileButton>
            <span
              className="text-sm font-semibold text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              ChatGPT 订阅管理
            </span>
          </div>

          {oauthAccounts.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-caption font-medium text-[var(--ink-2)]">
                已连接账号
              </span>
              <SelectField
                ariaLabel="选择或添加 ChatGPT 账号"
                value={selectedOAuthVal}
                options={subViewOAuthOptions}
                disabled={!!busy}
                onChange={(val) => {
                  setSelectedOAuthVal(val)
                  const hit = oauthAccounts.find((a) => String(a.id) === val)
                  if (hit) setAllowBg(hit.allow_background)
                }}
              />
            </div>
          )}

          <p className="text-caption leading-6 text-[var(--muted)]">
            授权凭据仅保存在本机。点击「连接 ChatGPT 账号」后将在浏览器打开官方登录页，授权完成即可直接调用您的 ChatGPT Plus / Pro 订阅额度。
          </p>

          <label className="flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3.5 cursor-pointer">
            <input
              type="checkbox"
              checked={allowBg}
              onChange={(e) => void toggleBackground(e.target.checked)}
              className="mt-0.5"
            />
            <span className="text-caption leading-5 space-y-0.5">
              <strong className="block text-[13px] font-medium text-[var(--ink)]">
                允许后台任务使用订阅额度
              </strong>
              <span className="text-[var(--muted)]">
                用于异步出题、讲义生成与错题巩固等后台任务。
              </span>
            </span>
          </label>

          {selectedOAuthAccount && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--ink)] truncate">
                    {selectedOAuthAccount.email}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-caption text-[var(--muted)]">
                    <span className="badge">
                      {selectedOAuthAccount.plan_type.toUpperCase()}
                    </span>
                    {selectedOAuthAccount.is_active && (
                      <span className="badge teal">当前生效账号</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {!selectedOAuthAccount.is_active && (
                    <TactileButton
                      variant="outline"
                      size="xs"
                      disabled={!!busy}
                      loading={busy === 'acct'}
                      onClick={() =>
                        void selectChatGPTAccount(selectedOAuthAccount.id)
                      }
                    >
                      设为当前账号
                    </TactileButton>
                  )}
                  <TactileButton
                    variant="ghost"
                    size="xs"
                    disabled={!!busy}
                    className="!text-[var(--crimson)]"
                    iconLeft={<Trash2 size={13} />}
                    onClick={() =>
                      void removeChatGPTAccount(selectedOAuthAccount)
                    }
                  >
                    断开
                  </TactileButton>
                </div>
              </div>

              {sub && sub.models.length > 0 && selectedOAuthAccount.is_active && (
                <div className="space-y-2 pt-2.5 border-t border-[var(--line)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-caption font-medium text-[var(--ink-2)]">
                      选择订阅模型（点击设为当前默认）
                    </span>
                    <button
                      type="button"
                      disabled={!!busy}
                      className="link text-caption"
                      onClick={() => void refreshChatGPTModels()}
                    >
                      <RefreshCw
                        size={12}
                        className={busy === 'refresh_oauth' ? 'animate-spin' : ''}
                      />
                      同步目录
                    </button>
                  </div>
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
                          className={
                            (isCur ? 'badge blue' : 'badge') +
                            ' cursor-pointer hover:border-[var(--indigo)] transition-colors'
                          }
                          onClick={() =>
                            void activateModel('chatgpt_oauth', m.id)
                          }
                        >
                          {isCur && <Check size={12} />}
                          {m.id}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {selectedOAuthAccount.is_active && (
                <div className="pt-2 border-t border-[var(--line)]">
                  <TactileButton
                    variant="outline"
                    size="xs"
                    loading={busy === 'test:chatgpt_oauth'}
                    disabled={!!busy && busy !== 'test:chatgpt_oauth'}
                    iconLeft={<Activity size={13} />}
                    onClick={() =>
                      void testProvider(
                        'chatgpt_oauth',
                        active.provider === 'chatgpt_oauth'
                          ? active.model_name
                          : sub?.models[0]?.id || 'gpt-6.3-astra',
                      )
                    }
                  >
                    测试连通性
                  </TactileButton>
                </div>
              )}
            </div>
          )}

          {pendingSession && (
            <div
              className="rounded-xl border p-4 space-y-3 text-caption"
              style={{
                borderColor: 'color-mix(in srgb, var(--indigo) 38%, var(--line))',
                background: 'var(--indigo-wash)',
              }}
            >
              <div className="flex items-center justify-between gap-2 font-medium text-[var(--indigo)]">
                <span className="inline-flex items-center gap-2">
                  <RefreshCw size={14} className="animate-spin" />
                  正在等待浏览器完成授权…
                </span>
                <a
                  href={pendingSession.auth_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link text-caption"
                >
                  重新打开授权页
                  <ExternalLink size={12} />
                </a>
              </div>
              <p className="text-[var(--ink-2)] leading-5">
                已在新标签页打开 OpenAI 登录页。登录并确认授权后，此处将自动完成绑定。
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="link text-caption"
                  onClick={() => setShowManual((v) => !v)}
                >
                  {showManual
                    ? '收起手动回调输入'
                    : '无法自动回跳？点此手动粘贴回调链接'}
                </button>
                <button
                  type="button"
                  className="link text-caption"
                  onClick={() => {
                    setPendingSession(null)
                    setShowManual(false)
                    setErr('')
                  }}
                >
                  取消等待
                </button>
              </div>
              {showManual && (
                <form className="flex gap-2 pt-1" onSubmit={submitManualCallback}>
                  <input
                    className="field flex-1 text-caption"
                    value={manualUrl}
                    onChange={(e) => setManualUrl(e.target.value)}
                    placeholder="粘贴跳转后的完整回调地址"
                  />
                  <TactileButton
                    type="submit"
                    variant="primary"
                    size="xs"
                    loading={busy === 'manual'}
                    disabled={!manualUrl.trim()}
                  >
                    完成授权
                  </TactileButton>
                </form>
              )}
            </div>
          )}

          {err && <ErrorNotice error={err} />}
          {testRes && <TestResultCard res={testRes} />}

          <div className="space-y-3 pt-2 border-t border-[var(--line)]">
            <TactileButton
              variant="primary"
              size="md"
              className="w-full"
              loading={busy === 'auth'}
              disabled={!!busy && busy !== 'auth'}
              iconLeft={<SlidersHorizontal size={15} />}
              onClick={() => void startBrowserAuth()}
            >
              {busy === 'auth' ? '正在前往授权页…' : '连接 ChatGPT 账号'}
            </TactileButton>

            <div className="flex items-center justify-center gap-5 text-caption text-[var(--muted)]">
              <a
                href="https://openai.com/policies/privacy-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[var(--ink)] underline underline-offset-2"
              >
                OpenAI 隐私说明
              </a>
              <a
                href="https://chatgpt.com/#settings/Subscription"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[var(--ink)] underline underline-offset-2"
              >
                查看订阅用量
              </a>
            </div>
          </div>
        </motion.div>
      )}

      {view.kind === 'provider' && editingProvider && (
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 16 }}
          transition={EASE_OUT_FAST}
          className="space-y-5"
        >
          {/* Hierarchical Sub-View Header */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <TactileButton
              variant="ghost"
              size="xs"
              iconLeft={<ChevronLeft size={15} />}
              onClick={goRoot}
            >
              返回设置
            </TactileButton>
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="text-sm font-semibold text-[var(--ink)] truncate"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                {shortProviderName(editingProvider.name)}
              </span>
              <span
                className={editingProvider.configured ? 'badge teal' : 'badge'}
              >
                {editingProvider.configured ? '已配置' : '未配置'}
              </span>
            </div>
          </div>

          <p className="text-caption leading-6 text-[var(--muted)]">
            {PROVIDER_SUMMARY[editingProvider.id] ?? editingProvider.notes}
          </p>

          <div className="space-y-3.5">
            <label className="grid gap-1.5 text-caption font-medium text-[var(--ink-2)]">
              接口地址（Base URL）
              <input
                className="field font-mono text-[13px]"
                type="url"
                value={baseUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </label>

            {editingProvider.requires_api_key && (
              <div className="grid gap-1.5">
                <label
                  htmlFor="orrery-provider-apikey"
                  className="text-caption font-medium text-[var(--ink-2)]"
                >
                  API 密钥
                </label>
                <div className="relative">
                  <input
                    id="orrery-provider-apikey"
                    className="field w-full pr-10 font-mono text-[13px]"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={apiKey}
                    placeholder={
                      editingProvider.masked_api_key
                        ? `已保存 ${editingProvider.masked_api_key}，留空沿用`
                        : '输入 API Key（如 sk-...）'
                    }
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 grid h-7 w-7 place-items-center rounded text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                    onClick={() => setShowKey((v) => !v)}
                  >
                    {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            )}

            {editingProvider.models.length > 0 && (
              <div className="grid gap-1.5">
                <span className="text-caption font-medium text-[var(--ink-2)]">
                  选择常用模型
                </span>
                <SelectField
                  ariaLabel="选择常用模型"
                  value={
                    editingProvider.models.includes(customModel)
                      ? customModel
                      : ''
                  }
                  placeholder="从预设或已同步目录选择…"
                  options={editingProvider.models.map((m) => ({
                    value: m,
                    label: m,
                    hint:
                      active.provider === editingProvider.id &&
                      active.model_name === m
                        ? '当前默认'
                        : undefined,
                  }))}
                  disabled={!!busy}
                  onChange={(val) => setCustomModel(val)}
                />
              </div>
            )}

            <label className="grid gap-1.5 text-caption font-medium text-[var(--ink-2)]">
              默认或自定义模型 ID
              <input
                className="field font-mono text-[13px]"
                value={customModel}
                placeholder={
                  editingProvider.models[0] || '如 gpt-5 / deepseek-reasoner'
                }
                onChange={(e) => setCustomModel(e.target.value)}
              />
            </label>
          </div>

          {/* Connectivity Test & Sync (clearly separated from Save / Set Default) */}
          <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-[var(--line)]">
            <div className="flex items-center gap-2 flex-wrap">
              <TactileButton
                variant="outline"
                size="xs"
                loading={busy === 'test:' + editingProvider.id}
                disabled={!!busy && busy !== 'test:' + editingProvider.id}
                iconLeft={<Activity size={13} />}
                onClick={() =>
                  void testProvider(
                    editingProvider.id,
                    customModel.trim() ||
                      editingProvider.models[0] ||
                      'gpt-4o-mini',
                    baseUrl.trim(),
                    apiKey.trim(),
                  )
                }
              >
                测试连通性
              </TactileButton>
              {editingProvider.configured && (
                <TactileButton
                  variant="ghost"
                  size="xs"
                  disabled={!!busy}
                  iconLeft={
                    <RefreshCw
                      size={13}
                      className={
                        busy === 'fetch:' + editingProvider.id
                          ? 'animate-spin'
                          : ''
                      }
                    />
                  }
                  onClick={() => void fetchRemote(editingProvider.id)}
                >
                  同步模型列表
                </TactileButton>
              )}
            </div>

            {editingProvider.configured && (
              <TactileButton
                variant="ghost"
                size="xs"
                className="!text-[var(--crimson)]"
                disabled={!!busy}
                iconLeft={<Trash2 size={13} />}
                onClick={() => void removeProvider(editingProvider)}
              >
                移除密钥
              </TactileButton>
            )}
          </div>

          {err && <ErrorNotice error={err} />}
          {testRes && <TestResultCard res={testRes} />}

          {/* Primary Save / Set Default Actions */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
            <TactileButton
              variant="outline"
              size="sm"
              loading={busy === 'save'}
              disabled={!!busy && busy !== 'save'}
              onClick={() => void saveProvider(editingProvider, false)}
            >
              仅保存配置
            </TactileButton>
            <TactileButton
              variant="primary"
              size="sm"
              loading={busy === 'save_activate'}
              disabled={!!busy && busy !== 'save_activate'}
              iconLeft={<Check size={14} />}
              onClick={() => void saveProvider(editingProvider, true)}
            >
              保存并设为当前默认
            </TactileButton>
          </div>

          {/* Direct Default Model Switcher for Already-Configured Provider */}
          {editingProvider.configured && editingProvider.models.length > 0 && (
            <section className="space-y-2 pt-2 border-t border-[var(--line)]">
              <div className="text-caption font-medium text-[var(--muted)]">
                切换该通道下的默认模型
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] divide-y divide-[var(--line)] overflow-hidden">
                {editingProvider.models.map((m) => {
                  const isCurrent =
                    active.source !== 'unconfigured' &&
                    active.provider === editingProvider.id &&
                    active.model_name === m
                  return (
                    <div
                      key={m}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-caption"
                    >
                      <span className="font-mono text-[var(--ink)] truncate">
                        {m}
                      </span>
                      {isCurrent ? (
                        <span className="badge blue shrink-0">
                          <Check size={11} />
                          当前默认
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={!!busy}
                          className="link text-caption shrink-0"
                          onClick={() => void activateModel(editingProvider.id, m)}
                        >
                          设为当前默认
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
