import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Search, Settings2, SlidersHorizontal } from 'lucide-react'
import { api, errorMessage } from './api'
import {
  OriginPopover,
  SegmentedControl,
  type SegmentedControlOption,
} from './design'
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

export interface ModelSessionOverride {
  provider: string
  model_name: string
  reasoning_effort: string
  onSelect: (next: {
    provider: string
    model_name: string
    label: string
    reasoning_effort: string
  }) => void
}

const EFFORTS = ['low', 'medium', 'high'] as const
type Effort = (typeof EFFORTS)[number]

const EFFORT_LABEL: Record<Effort, string> = {
  low: '快速',
  medium: '标准',
  high: '深度',
}

const EFFORT_OPTIONS: ReadonlyArray<SegmentedControlOption<Effort>> = [
  { value: 'low', label: '快速' },
  { value: 'medium', label: '标准' },
  { value: 'high', label: '深度' },
]

export default function ModelSwitcher({
  onChanged,
  align = 'up',
  compact = false,
  sessionOverride,
}: {
  onChanged?: () => void
  align?: 'up' | 'down'
  compact?: boolean
  sessionOverride?: ModelSessionOverride
}) {
  const { settings, notify } = useWorkspace()
  const [catalog, setCatalog] = useState<LLMCatalog>()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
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
      const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
      return () => window.clearTimeout(timer)
    }
    setQuery('')
  }, [open])

  const active = catalog?.active
  const globalConfigured = Boolean(active && active.source !== 'unconfigured')

  const effectiveProvider = sessionOverride
    ? sessionOverride.provider || (globalConfigured ? active?.provider ?? '' : '')
    : globalConfigured
      ? active?.provider ?? ''
      : ''
  const effectiveModelName = sessionOverride
    ? sessionOverride.model_name || (globalConfigured ? active?.model_name ?? '' : '')
    : globalConfigured
      ? active?.model_name ?? ''
      : ''

  const rawEffort = (
    sessionOverride
      ? sessionOverride.reasoning_effort || active?.reasoning_effort || 'medium'
      : active?.reasoning_effort || 'medium'
  ) as Effort
  const effort: Effort = EFFORTS.includes(rawEffort) ? rawEffort : 'medium'

  const isUnconfigured = sessionOverride
    ? !effectiveProvider || !effectiveModelName
    : !globalConfigured

  const matchedModel = (catalog?.models ?? []).find(
    (m) => m.provider === effectiveProvider && m.model_id === effectiveModelName,
  )
  const effectiveDisplayName = matchedModel?.label || effectiveModelName

  function isRowActive(m: CatalogModel): boolean {
    if (sessionOverride) {
      return (
        !isUnconfigured &&
        m.provider === effectiveProvider &&
        m.model_id === effectiveModelName
      )
    }
    return m.active
  }

  async function pickModel(m: CatalogModel) {
    if (!m.available) {
      setOpen(false)
      settings('model')
      notify(
        m.provider === 'chatgpt_oauth'
          ? '请先在设置中点击「连接 ChatGPT 账号」完成授权'
          : `请先在模型设置中配置 ${m.provider_name} 密钥后即可切换至 ${m.model_id}`,
      )
      return
    }
    if (sessionOverride) {
      sessionOverride.onSelect({
        provider: m.provider,
        model_name: m.model_id,
        label: m.label,
        reasoning_effort: effort,
      })
      setOpen(false)
      onChanged?.()
      notify(`已为当前对话切换至 ${m.label}`)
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
      notify(
        `已切换至 ${m.label}（${m.channel === 'subscription' ? '订阅直连' : m.provider_name}）`,
      )
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function setEffortValue(next: Effort) {
    if (isUnconfigured) {
      setOpen(false)
      settings('model')
      return
    }
    if (next === effort) return
    if (sessionOverride) {
      sessionOverride.onSelect({
        provider: effectiveProvider,
        model_name: effectiveModelName,
        label: effectiveDisplayName,
        reasoning_effort: next,
      })
      onChanged?.()
      notify(`思考深度已切换为「${EFFORT_LABEL[next]}」`)
      return
    }
    if (!active) return
    setBusy(true)
    try {
      await api.post('/api/llm/switch', {
        provider: active.provider,
        model_name: active.model_name,
        reasoning_effort: next,
      })
      await loadCatalog()
      onChanged?.()
      notify(`思考深度已切换为「${EFFORT_LABEL[next]}」`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function cycleEffort() {
    const next = EFFORTS[(EFFORTS.indexOf(effort) + 1) % EFFORTS.length]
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
  const sorted = [...filtered].sort((a, b) => {
    const aActive = isRowActive(a)
    const bActive = isRowActive(b)
    if (aActive !== bActive) return aActive ? -1 : 1
    if (a.available !== b.available) return a.available ? -1 : 1
    if (a.channel !== b.channel) return a.channel === 'subscription' ? -1 : 1
    return 0
  })

  const currentLabel = isUnconfigured
    ? compact
      ? '配置模型'
      : '未连接模型（点击接入）'
    : sessionOverride
      ? effectiveDisplayName
      : compact
        ? '模型'
        : effectiveModelName

  return (
    <div className="lh-switcher">
      <OriginPopover
        open={open}
        onOpenChange={setOpen}
        side={align === 'down' ? 'bottom' : 'top'}
        align={align === 'down' ? 'start' : 'end'}
        sideOffset={8}
        ariaLabel="模型与思考深度"
        contentClassName="!p-0 !w-[min(360px,88vw)] !max-w-none overflow-hidden flex flex-col"
        trigger={
          <button
            type="button"
            className="lh-pill !text-[13px]"
            style={
              isUnconfigured
                ? {
                    borderColor:
                      'color-mix(in srgb, var(--brass) 58%, var(--line))',
                    background: 'var(--brass-soft)',
                    color: 'var(--brass)',
                  }
                : undefined
            }
            disabled={busy}
            title={
              isUnconfigured
                ? '点击配置推理模型'
                : `当前模型：${effectiveDisplayName}（${EFFORT_LABEL[effort]}）`
            }
          >
            <SlidersHorizontal
              size={13}
              style={{
                color: isUnconfigured ? 'var(--brass)' : 'var(--indigo)',
              }}
            />
            <span className="truncate max-w-[152px]">{currentLabel}</span>
            <ChevronDown
              size={13}
              className={
                'opacity-70 transition-transform duration-150 ' +
                (open ? 'rotate-180' : '')
              }
            />
          </button>
        }
      >
        <div className="lh-pop-search">
          <Search size={14} className="text-[var(--muted)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索模型或通道…"
            aria-label="搜索模型或通道"
          />
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-3 py-2 text-[13px]">
          <span className="text-[var(--muted)]">思考深度</span>
          <SegmentedControl
            ariaLabel="切换思考深度"
            options={EFFORT_OPTIONS}
            value={effort}
            onChange={(next) => {
              if (!busy) void setEffortValue(next)
            }}
            size="xs"
            tone="indigo"
            layoutId={
              sessionOverride
                ? 'orrery-switcher-effort-session'
                : 'orrery-switcher-effort'
            }
          />
        </div>

        <div className="lh-pop-list overscroll-contain" data-scroll-area="true">
          {sorted.length === 0 ? (
            <div className="lh-pop-empty">未找到匹配模型</div>
          ) : (
            sorted.map((m) => {
              const rowActive = isRowActive(m)
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={busy}
                  className={
                    'lh-model-row cursor-pointer' +
                    (rowActive ? ' is-active' : '') +
                    (!m.available ? ' is-locked' : '')
                  }
                  onClick={() => void pickModel(m)}
                >
                  <div className="lh-mr-left">
                    <div className="lh-mr-title">
                      <span className="truncate">{m.label}</span>
                      {rowActive && (
                        <Check
                          size={13}
                          className="shrink-0"
                          style={{ color: 'var(--emerald)' }}
                        />
                      )}
                    </div>
                    <div className="lh-mr-sub">
                      {m.provider_name} · {m.model_id}
                    </div>
                  </div>
                  <div className="lh-mr-right">
                    <span
                      className={
                        'lh-mr-price ' +
                        (m.channel === 'subscription' ? 'is-sub' : '')
                      }
                    >
                      {m.available
                        ? m.price
                        : m.provider === 'chatgpt_oauth'
                          ? '前往授权'
                          : '未配置密钥'}
                    </span>
                    <span className="lh-mr-ctx">{m.context}</span>
                  </div>
                </button>
              )
            })
          )}
        </div>

        <div className="lh-pop-foot">
          <span className="truncate">
            {isUnconfigured
              ? '当前：内置演示引擎'
              : `${effectiveDisplayName} · ${EFFORT_LABEL[effort]}${sessionOverride ? ' · 仅本会话' : ''}`}
          </span>
          <button
            type="button"
            className="lh-pop-manage cursor-pointer"
            onClick={() => {
              setOpen(false)
              settings('model')
            }}
          >
            <Settings2 size={13} />
            模型与连接设置
          </button>
        </div>
      </OriginPopover>

      {!compact && (
        <button
          type="button"
          className="lh-pill lh-effort !text-[13px]"
          disabled={busy}
          onClick={() => void cycleEffort()}
          title="点击切换思考深度（快速 / 标准 / 深度）"
        >
          <span>{EFFORT_LABEL[effort]}</span>
          <ChevronDown size={12} className="opacity-70" />
        </button>
      )}
    </div>
  )
}
