import { useState, type FormEvent } from 'react'
import {
  Activity,
  ArrowRight,
  Atom,
  BookOpen,
  Check,
  CircleAlert,
  CircleCheck,
  FlaskConical,
  MapPin,
  RotateCcw,
  Sigma,
} from 'lucide-react'
import { api, errorMessage } from './api'
import type {
  LLMConfigOut,
  LLMConfigUpsert,
  LLMProviderPreset,
  LLMTestRequest,
  LLMTestResponse,
  ProvinceOut,
  UserOut,
  UserProfileUpdate,
} from './types'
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
      const profile: UserProfileUpdate = { province_code: code }
      if (!teacher) profile.grade = grade
      const { data } = await api.patch<UserOut>('/api/users/me/profile', profile)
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

type ModelData = { providers: LLMProviderPreset[]; config: LLMConfigOut }
const origins = { user_byok: '个人已启用', server_env: '服务端默认', unconfigured: '内置演示引擎' }

export function ModelSettings({ onClose }: Close) {
  const [reset, setReset] = useState(false)
  const { data, loading, error, reload } = useLoad(async () => {
    const [providers, config] = await Promise.all([
      api.get<LLMProviderPreset[]>('/api/llm/providers'),
      api.get<LLMConfigOut>('/api/llm/config'),
    ])
    return { providers: providers.data, config: config.data }
  }, [])

  return (
    <Modal drawer title="AI 模型设置" onClose={onClose}>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorNotice error={error} retry={reload} />
      ) : data?.providers.length ? (
        <ModelForm
          {...data}
          reset={reset}
          reload={() => {
            setReset(true)
            reload()
          }}
        />
      ) : (
        <ErrorNotice error="暂无可选模型提供商" retry={reload} />
      )}
    </Modal>
  )
}

function ModelForm({ providers, config, reload, reset }: ModelData & { reload: () => void; reset: boolean }) {
  const [saved, setSaved] = useState(config)
  const [provider, setProvider] = useState(
    () => providers.find((p) => p.id === config.provider) ?? providers[0],
  )
  const [base, setBase] = useState(config.base_url || provider.default_base_url)
  const [model, setModel] = useState(config.model_name || provider.recommended_models[0] || '')
  const [key, setKey] = useState('')
  const [temperature, setTemperature] = useState(config.temperature)
  const [result, setResult] = useState<LLMTestResponse>()
  const [confirmation, setConfirmation] = useState(reset ? '已清除个人模型配置' : '')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<'test' | 'save' | 'reset'>()
  const [confirmReset, setConfirmReset] = useState(false)
  const groups = Array.from(new Set(providers.map((p) => p.category)))
  const sameEndpoint = provider.id === saved.provider && base.trim() === saved.base_url
  const canKeepKey = sameEndpoint && saved.has_api_key && saved.source === 'user_byok'

  function clearFeedback() {
    setResult(undefined)
    setConfirmation('')
    setError('')
    setConfirmReset(false)
  }

  function selectProvider(id: string) {
    const preset = providers.find((p) => p.id === id)!
    setProvider(preset)
    setBase(
      preset.id === saved.provider ? saved.base_url || preset.default_base_url : preset.default_base_url,
    )
    setModel(preset.id === saved.provider ? saved.model_name : (preset.recommended_models[0] ?? ''))
    setKey('')
  }

  async function run(action: 'test' | 'save' | 'reset') {
    clearFeedback()
    setPending(action)
    try {
      if (action === 'reset') {
        await api.delete('/api/llm/config')
        reload()
        return
      }
      const isCodexCli = provider.id === 'codex_cli'
      const normalizedBase = isCodexCli ? 'local://codex-cli' : base.trim()
      if ((!isCodexCli && !/^https?:\/\//i.test(normalizedBase)) || !model.trim()) {
        setError('请填写有效的 HTTP 或 HTTPS 接口地址和模型名称。')
        return
      }
      // The API reuses its active key when omitted. Only reuse it on the same endpoint.
      const canTestActive = action === 'test' && sameEndpoint && saved.has_api_key
      if (provider.requires_api_key && !key.trim() && !canKeepKey && !canTestActive) {
        setError('请为当前接口填写自己的 API Key。')
        return
      }
      const request = {
        provider: provider.id,
        base_url: normalizedBase,
        model_name: model.trim(),
        api_key: key.trim() || (provider.requires_api_key ? null : isCodexCli ? 'codex-cli' : 'ollama'),
      } satisfies LLMTestRequest
      if (action === 'test') {
        const { data } = await api.post<LLMTestResponse>('/api/llm/test', request)
        setResult(data)
      } else {
        const body: LLMConfigUpsert = { ...request, temperature }
        const { data } = await api.put<LLMConfigOut>('/api/llm/config', body)
        setSaved(data)
        setKey('')
        setBase(data.base_url)
        setModel(data.model_name)
        setConfirmation('模型配置已保存')
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setPending(undefined)
    }
  }

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        void run('save')
      }}
    >
      <div className="rounded-lg bg-[var(--paper)] p-4">
        <div className="row justify-between">
          <span className="font-medium">当前配置</span>
          <span className={saved.source === 'unconfigured' ? 'badge' : 'badge teal'}>
            {origins[saved.source]}
          </span>
        </div>
        {saved.source !== 'unconfigured' && (
          <p className="muted mt-2 break-all text-sm">
            {saved.provider === 'codex_cli' ? 'ChatGPT 订阅（Codex CLI）· ' : ''}
            {saved.model_name}
            {saved.masked_api_key && saved.provider !== 'ollama' && saved.provider !== 'codex_cli' && (
              <span className="ml-3">{saved.masked_api_key}</span>
            )}
          </p>
        )}
      </div>
      <fieldset className="grid min-w-0 gap-5" disabled={!!pending} onChange={clearFeedback}>
        <label className="grid min-w-0 gap-2">
          模型提供商
          <select
            className="field min-w-0"
            value={provider.id}
            onChange={(e) => selectProvider(e.target.value)}
          >
            {groups.map((group) => (
              <optgroup label={group} key={group}>
                {providers
                  .filter((p) => p.category === group)
                  .map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {provider.id === 'codex_cli' ? (
          <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--mint)] p-4 text-sm leading-6">
            <div className="font-semibold text-[var(--teal)]">ChatGPT Plus / Pro 订阅直连模式</div>
            <p className="text-[var(--secondary)]">
              无需单独申请 OpenAI API Key。系统会直接调用你本机已登录的官方 <code>codex</code> CLI（走您的 ChatGPT
              订阅额度），在「AI 课本精讲」「全局伴学助教」「AI 识题」中提供完整 GPT 推理与讲解。
            </p>
            <p className="muted text-xs">
              提示：此通道适用于本机与桌面端软件运行；部署到公网云服务器供多人使用时，请改选下方 API 通道或在课本讲堂使用「ChatGPT 网页联动」。
            </p>
          </div>
        ) : (
          <label className="grid gap-2">
            接口地址（Base URL）
            <input
              className="field"
              type="url"
              autoComplete="off"
              required
              maxLength={255}
              placeholder="https://example.com/v1"
              value={base}
              onChange={(e) => {
                setBase(e.target.value)
                setKey('')
              }}
            />
          </label>
        )}
        <div className="space-y-2">
          <label className="grid gap-2">
            模型名称
            <input
              className="field"
              required
              maxLength={128}
              value={model}
              placeholder="输入模型 ID"
              onChange={(e) => setModel(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {provider.recommended_models.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={name === model}
                className={name === model ? 'badge blue' : 'badge'}
                onClick={() => {
                  clearFeedback()
                  setModel(name)
                }}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        {provider.requires_api_key ? (
          <label className="grid gap-2">
            API Key
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              maxLength={512}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={canKeepKey ? '留空沿用已保存的密钥' : '输入当前接口的密钥'}
            />
            <span className="muted text-xs leading-5">
              {saved.source === 'server_env' && sameEndpoint
                ? '留空可测试服务端配置，保存个人配置需填写自己的密钥。'
                : '密钥保存在服务端。更换接口地址后，请重新输入。'}
            </span>
          </label>
        ) : provider.id === 'codex_cli' ? (
          <p className="muted text-xs leading-5">
            已自动复用本机 Codex CLI 登录态；首次使用请点击下方「测试连接」验证订阅状态，再点击「保存配置」生效。
          </p>
        ) : (
          <p className="muted text-sm">本地部署无需密钥，请先启动 Ollama 服务。</p>
        )}
        <label className="grid gap-2">
          <span className="flex justify-between">
            生成随机度（Temperature）<span className="tabular-nums">{temperature.toFixed(1)}</span>
          </span>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.1}
            value={temperature}
            onChange={(e) => setTemperature(Number(e.target.value))}
            className="w-full accent-[var(--blue)]"
          />
        </label>
      </fieldset>
      <div aria-live="polite" className="empty:hidden">
        {confirmation && (
          <p className="flex items-center gap-2 text-[var(--teal)]">
            <CircleCheck size={17} />
            {confirmation}
          </p>
        )}
        {!!error && <ErrorNotice error={error} />}
        {result && (
          <div
            className={
              'rounded-lg p-3 text-sm ' +
              (result.ok ? 'bg-[var(--mint)] text-[var(--teal)]' : 'bg-[var(--alert)] text-[var(--rose)]')
            }
          >
            <div className="flex items-center gap-2 font-medium">
              {result.ok ? <CircleCheck size={17} /> : <CircleAlert size={17} />}
              {result.ok ? '连接成功' : '连接失败'}
              <span className="ml-auto tabular-nums">{result.latency_ms} ms</span>
            </div>
            <p className="mt-1 break-words leading-relaxed">{result.message}</p>
          </div>
        )}
      </div>
      <div className="row border-t border-[var(--line)] pt-4">
        <button type="button" className="btn" disabled={!!pending} onClick={() => void run('test')}>
          <Activity size={16} />
          {pending === 'test' ? '测试中…' : '测试连接'}
        </button>
        <button className="btn primary ml-auto" disabled={!!pending}>
          <Check size={16} />
          {pending === 'save' ? '保存中…' : '保存配置'}
        </button>
      </div>
      {saved.source === 'user_byok' &&
        (confirmReset ? (
          <div className="space-y-3 rounded-lg border border-[var(--line)] p-4">
            <p>清除个人密钥和模型设置，恢复服务端默认配置？</p>
            <div className="row justify-end">
              <button type="button" className="btn ghost" onClick={() => setConfirmReset(false)}>
                取消
              </button>
              <button type="button" className="btn danger" onClick={() => void run('reset')}>
                确认清除
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="btn ghost self-start"
            disabled={!!pending}
            onClick={() => setConfirmReset(true)}
          >
            <RotateCcw size={15} />
            恢复服务端默认配置
          </button>
        ))}
    </form>
  )
}
