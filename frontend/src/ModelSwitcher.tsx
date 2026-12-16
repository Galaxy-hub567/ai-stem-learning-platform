import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Search, Settings2, Sparkles } from 'lucide-react'
import { api, errorMessage } from './api'
import { useWorkspace } from './ui'

export interface CatalogModel {
  id: string
  provider: string
  provider_name: string
  channel: 'subscription' | 'api' | 'local'
  model_id: string
  label: string
  price: string
  context: string
  available: boolean
  active: boolean
}

export interface ChatGPTAccountInfo {
  id: number
  email: string
  chatgpt_account_id: string
  plan_type: string
  allow_background: boolean
  is_active: boolean
  models: { id: string; label: string; tier: string }[]
  expires_at: string
  updated_at: string
}

export interface LLMCatalog {
  active: {
    source: string
    provider: string
    base_url: string
    model_name: string
    has_api_key: boolean
    masked_api_key: string
    temperature: number
    reasoning_effort: string
  }
  subscriptions: {
    id: string
    name: string
    connected: boolean
    transport: string
    active_account?: ChatGPTAccountInfo | null
    accounts?: ChatGPTAccountInfo[]
    models: { id: string; label: string; tier: string }[]
    notes: string
  }[]
  api_providers: {
    id: string
    name: string
    category: string
    channel: string
    requires_api_key: boolean
    configured: boolean
    base_url: string
    masked_api_key: string
    models: string[]
    notes: string
  }[]
  models: CatalogModel[]
}

const efforts = ['low', 'medium', 'high'] as const
type Effort = (typeof efforts)[number]

export default function ModelSwitcher({
  onChanged,
  align = 'up',
  compact = false,
}: {
  onChanged?: () => void
  align?: 'up' | 'down'
  compact?: boolean
}) {
  const { settings, notify } = useWorkspace()
  const [catalog, setCatalog] = useState<LLMCatalog>()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  async function loadCatalog() {
    try {
      const { data } = await api.get<LLMCatalog>('/api/llm/catalog')
      setCatalog(data)
    } catch {
      /* handled softly */
    }
  }

  useEffect(() => {
    void loadCatalog()
  }, [])

  useEffect(() => {
    if (open) {
      void loadCatalog()
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [open])

  useEffect(() => {
    function onDocDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  const active = catalog?.active
  const effort = (efforts.includes((active?.reasoning_effort as Effort) || 'medium')
    ? active?.reasoning_effort
    : 'medium') as Effort

  async function pickModel(m: CatalogModel) {
    if (!m.available) {
      setOpen(false)
      settings('model')
      notify(
        m.provider === 'chatgpt_oauth'
          ? '请先在设置中点击「Continue with ChatGPT」完成浏览器授权'
          : `请先在「模型设置」中配置 ${m.provider_name} 密钥后即可切换至 ${m.model_id}`,
      )
      return
    }
    setBusy(true)
    try {
      await api.post('/api/llm/switch', {
        provider: m.provider,
        model_name: m.model_id,
        reasoning_effort: effort,
      })
      await loadCatalog()
      setOpen(false)
      onChanged?.()
      notify(`已切换至 ${m.label}（${m.channel === 'subscription' ? 'GPT 订阅' : m.provider_name}）`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const effortLabel: Record<string, string> = {
    low: '精简',
    medium: '均衡',
    high: '深度',
  }

  async function setEffortValue(next: (typeof efforts)[number]) {
    if (!active || active.source === 'unconfigured') {
      settings('model')
      return
    }
    if (next === effort) return
    setBusy(true)
    try {
      await api.post('/api/llm/switch', {
        provider: active.provider,
        model_name: active.model_name,
        reasoning_effort: next,
      })
      await loadCatalog()
      onChanged?.()
      notify(`思考深度已切换为「${effortLabel[next] ?? next}」`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function cycleEffort() {
    const next = efforts[(efforts.indexOf(effort) + 1) % efforts.length]
    await setEffortValue(next)
  }

  const q = query.trim().toLowerCase()
  const filtered = (catalog?.models ?? []).filter((m) => {
    if (!q) return true
    return (
      m.label.toLowerCase().includes(q) ||
      m.model_id.toLowerCase().includes(q) ||
      m.provider_name.toLowerCase().includes(q) ||
      m.channel.includes(q)
    )
  })
  // Put available & subscription models first
  const sorted = [...filtered].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    if (a.available !== b.available) return a.available ? -1 : 1
    if (a.channel !== b.channel) return a.channel === 'subscription' ? -1 : 1
    return 0
  })

  const isUnconfigured = !active || active.source === 'unconfigured'
  const currentLabel = isUnconfigured
    ? compact
      ? '配置模型'
      : '未连接模型（点击接入）'
    : compact
      ? '模型'
      : active.model_name

  return (
    <div className="lh-switcher" ref={rootRef}>
      <button
        type="button"
        className={'lh-pill' + (isUnconfigured ? ' !border-amber-500/60 !text-amber-500' : '')}
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
        title={isUnconfigured ? '点击配置推理模型' : `当前模型：${active.model_name}（${effortLabel[effort] ?? effort}）`}
      >
        <Sparkles size={13} className={isUnconfigured ? 'text-amber-500' : 'text-[var(--indigo)]'} />
        <span className="truncate max-w-[140px]">{currentLabel}</span>
        <ChevronDown size={13} className="opacity-70" />
      </button>

      {!compact && (
        <button
          type="button"
          className="lh-pill lh-effort"
          disabled={busy}
          onClick={() => void cycleEffort()}
          title="点击切换思考深度（精简 / 均衡 / 深度）"
        >
          <span>{effortLabel[effort] ?? effort}</span>
          <ChevronDown size={12} className="opacity-70" />
        </button>
      )}

      {open && (
        <div className={'lh-popover ' + (align === 'down' ? 'is-down' : 'is-up')} role="dialog" aria-label="模型与思考深度">
          <div className="lh-pop-search">
            <Search size={14} className="opacity-60" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索模型或服务商…"
            />
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-3 py-2 text-xs">
            <span className="text-[var(--muted)]">思考深度</span>
            <div className="inline-flex items-center gap-1">
              {efforts.map((lv) => (
                <button
                  key={lv}
                  type="button"
                  disabled={busy}
                  onClick={() => void setEffortValue(lv)}
                  className={
                    'rounded-md px-2 py-0.5 text-[11.5px] transition-colors cursor-pointer ' +
                    (effort === lv
                      ? 'bg-[var(--indigo)] text-[#FAF7F0] font-medium'
                      : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]')
                  }
                >
                  {effortLabel[lv]}
                </button>
              ))}
            </div>
          </div>

          <div className="lh-pop-list overscroll-contain">
            {sorted.length === 0 ? (
              <div className="lh-pop-empty">未找到匹配模型</div>
            ) : (
              sorted.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={
                    'lh-model-row' +
                    (m.active ? ' is-active' : '') +
                    (!m.available ? ' is-locked' : '')
                  }
                  onClick={() => void pickModel(m)}
                >
                  <div className="lh-mr-left">
                    <div className="lh-mr-title">
                      <span>{m.label}</span>
                      {m.active && <Check size={13} className="text-[var(--teal)]" />}
                    </div>
                    <div className="lh-mr-sub">
                      {m.provider_name} · {m.model_id}
                    </div>
                  </div>
                  <div className="lh-mr-right">
                    <span className={'lh-mr-price ' + (m.channel === 'subscription' ? 'is-sub' : '')}>
                      {m.available ? m.price : m.provider === 'chatgpt_oauth' ? '点击去授权' : '未配置密钥'}
                    </span>
                    <span className="lh-mr-ctx">{m.context}</span>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="lh-pop-foot">
            <span className="truncate">
              {active?.source === 'unconfigured'
                ? '当前：内置演示引擎'
                : `${active?.model_name} · ${effortLabel[effort] ?? effort}`}
            </span>
            <button
              type="button"
              className="lh-pop-manage"
              onClick={() => {
                setOpen(false)
                settings('model')
              }}
            >
              <Settings2 size={13} />
              管理密钥与订阅
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
