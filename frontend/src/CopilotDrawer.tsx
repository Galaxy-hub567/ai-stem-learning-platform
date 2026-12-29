import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  Check,
  ChevronRight,
  Compass,
  ExternalLink,
  Globe,
  Loader2,
  PlayCircle,
  Quote,
  Send,
  MessageCircle,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { api, errorMessage } from './api'
import { SpatialDrawer, TactileButton, confirmAction } from './design'
import { ErrorNotice, Loading, useWorkspace } from './ui'
import { MarkdownMath } from './MarkdownMath'
import { MathText } from './MathText'
import ModelSwitcher, { type LLMCatalog } from './ModelSwitcher'
import { postSSE } from './sseClient'
import type { CopilotChatRequest, CopilotMessageOut } from './types'

type CopilotSubject = CopilotChatRequest['subject']

type LaunchDetail = {
  prompt?: string
  subject?: CopilotSubject
  selectedText?: string
}

export interface WebResourceItem {
  title: string
  url: string
  snippet: string
  source: string
  author?: string
  duration?: string
  kind: 'video' | 'article'
}

interface LiveStep {
  stage: string
  label: string
  startedAt: number
  duration_s?: number
}

interface SessionModelState {
  provider: string
  model_name: string
  label: string
  reasoning_effort: string
}

interface CompletedTurnMeta {
  elapsedSec: number
  steps: LiveStep[]
  thoughtText: string
}

export function askCopilot(
  prompt?: string,
  subject?: CopilotSubject,
  selectedText?: string,
) {
  window.dispatchEvent(
    new CustomEvent<LaunchDetail>('zhixu:copilot', {
      detail: { prompt, subject, selectedText },
    }),
  )
}

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  return trimmed.startsWith('http://') || trimmed.startsWith('https://')
}

function parseWebItems(raw: unknown): WebResourceItem[] {
  if (!Array.isArray(raw)) return []
  const items: WebResourceItem[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    if (!isSafeHttpUrl(rec.url)) continue
    const url = rec.url.trim()
    const kind =
      rec.kind === 'video' ||
      /bilibili\.com|youtube\.com|youtu\.be/i.test(url)
        ? 'video'
        : 'article'
    items.push({
      title: String(rec.title || url).trim(),
      url,
      snippet: String(rec.snippet || '').trim(),
      source: String(rec.source || '').trim(),
      author: String(rec.author || '').trim() || undefined,
      duration: String(rec.duration || '').trim() || undefined,
      kind,
    })
  }
  return items
}

function resolvePageLabel(
  pathname: string,
  search: string,
  fallbackPage: string,
): string {
  const path = pathname.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(search)

  if (path === '/me/review') {
    const kind = params.get('kind')
    if (kind === 'wrong') return '错题本'
    if (kind === 'cards') return '今日闪卡'
    return '复习中心'
  }
  if (path === '/me/notes') return '讲义与笔记'
  if (path === '/me/vault') return '个人资料库'
  if (path === '/me/classes') return '我的班级'
  if (path === '/me') return '知识图谱'
  if (path === '/' || path === '/learn' || path.startsWith('/learn/'))
    return '学习'
  if (path === '/explore' || path === '/gallery') return '科学展馆'
  if (path === '/subjects/math') return '数学实验室'
  if (path === '/subjects/physics') return '物理实验室'
  if (path === '/subjects/chemistry') return '化学实验室'
  if (path.startsWith('/subjects/')) return '学科实验室'
  if (path.startsWith('/exams')) return '专题测验'
  if (path === '/snap' || path === '/adaptive') return '识题与巩固'
  if (path === '/textbooks') return '课本精讲'
  if (path === '/provinces' || path === '/teacher/provinces') return '全国考情地图'
  if (path === '/knowledge') return '知识点清单'
  if (path === '/teacher/studio') return '试卷工坊'
  if (path === '/teacher/resources') return '教研资料库'
  if (path === '/teacher/review') return '答卷复核'
  if (path === '/teacher/classes') return '班级管理'
  if (path === '/teacher') return '教研总览'
  return fallbackPage || '当前页面'
}

function resolveQuickPrompts(
  role: string,
  pathname: string,
  search: string,
): string[] {
  const path = pathname.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(search)

  if (role === 'teacher') {
    if (path.startsWith('/teacher/studio')) {
      return [
        '如何细化简答题采分点？',
        '设计一组梯度变式题',
        '核查这套题的知识覆盖面',
        '压轴题常见陷阱怎么设置？',
      ]
    }
    if (path.startsWith('/teacher/resources')) {
      return [
        '把这份资料提炼成课堂讲义',
        '整理本节公式与易错提醒',
        '推荐配套课堂例题思路',
        '生成课前预习导学提纲',
      ]
    }
    if (path.startsWith('/teacher/review')) {
      return [
        '分析答卷的典型失分原因',
        '如何写更有针对性的评语？',
        '针对错题安排课堂讲评顺序',
        '归纳班级共性概念误区',
      ]
    }
    if (path.startsWith('/teacher/classes')) {
      return [
        '如何安排班级分层复习节奏？',
        '分析班级整体薄弱知识块',
        '推荐下阶段专题测验方向',
        '设计课后错题复盘任务',
      ]
    }
    if (path.startsWith('/teacher/provinces')) {
      return [
        '分析本省近三年高频考点',
        '对比不同考区压轴题风格',
        '梳理新课标卷核心命题趋势',
        '按考区调整高三复习侧重',
      ]
    }
    if (path === '/explore' || path.startsWith('/subjects/')) {
      return [
        '设计一个课堂互动实验环节',
        '如何用图像讲清这个核心概念？',
        '推荐配套探究引导问题',
        '梳理易混概念对比清单',
      ]
    }
    return [
      '帮我梳理本周教研重点',
      '推荐本章节备课思路',
      '设计分层巩固练习方案',
      '分析近期常见失分原因',
    ]
  }

  // Student-only routes & fallback (strictly learner-focused, never teacher prompts)
  if (path === '/me/review') {
    if (params.get('kind') === 'wrong') {
      return [
        '帮我归纳最近的错因类型',
        '按薄弱点出一道同类变式题',
        '怎样避免计算和审题失误？',
        '制定 15 分钟错题复盘计划',
      ]
    }
    return [
      '帮我把易忘公式编成口诀',
      '用提问的方式考考我',
      '梳理容易混淆的定理条件',
      '如何安排间隔复习效率最高？',
    ]
  }
  if (path === '/me/notes') {
    return [
      '帮我提炼当前专题的核心要点',
      '整理这章公式的适用条件',
      '把知识点整理成自测问答',
      '推荐更清晰的复盘笔记结构',
    ]
  }
  if (path === '/me/vault') {
    return [
      '帮我梳理资料里的关键概念',
      '把要点整理成考前速查清单',
      '对比容易弄混的结论与条件',
      '结合我的记录提复习建议',
    ]
  }
  if (path === '/me/classes') {
    return [
      '帮我拆解老师布置的重点',
      '理清这份练习的解题思路',
      '梳理这个专题的必考基础题',
      '做完练习后怎么高效复盘？',
    ]
  }
  if (path === '/me') {
    return [
      '梳理这些知识点的前后关联',
      '推荐下一步最该先修的章节',
      '电磁感应的核心思路怎么串联？',
      '如何把零散知识点织成体系？',
    ]
  }
  if (path === '/explore' || path === '/gallery' || path.startsWith('/subjects/')) {
    return [
      '解释这个实验背后的核心规律',
      '改变参数时现象为什么这样变？',
      '这个模型在高考中常怎么考？',
      '举一个生活中相关的例子',
    ]
  }
  if (path.startsWith('/exams')) {
    return [
      '考场答卷时间怎么合理分配？',
      '简答题怎么写步骤不丢过程分？',
      '给我一份快速审题避坑清单',
      '考完试如何高效做试卷复盘？',
    ]
  }
  if (path === '/snap' || path === '/adaptive') {
    return [
      '教我从题干快速提取隐含条件',
      '先给一个思路提示，别直接给答案',
      '复杂多过程题怎么拆步建模？',
      '算完结果怎么快速检验合理性？',
    ]
  }
  if (path === '/textbooks') {
    return [
      '帮我提炼这一章的核心框架',
      '把课本例题方法总结成通法',
      '这章在高考里常考哪些题型？',
      '用通俗语言再讲一遍这个定理',
    ]
  }
  if (path === '/provinces') {
    return [
      '分析我所在考区的数理化特点',
      '对比新课标 I 卷和 II 卷差异',
      '整理本省物理高频压轴考点',
      '数学压轴题平时怎么练更有效？',
    ]
  }
  if (path === '/knowledge') {
    return [
      '排查这一章的高频易错点',
      '按难易度排出这章复习顺序',
      '总结核心公式的推导与边界',
      '出一道中档综合题检验理解',
    ]
  }
  if (path === '/' || path === '/learn' || path.startsWith('/learn/')) {
    return [
      '帮我规划今天的复习顺序',
      '先给思路提示，带我拆解这道题',
      '用直觉和公式讲清核心概念',
      '出两道巩固小题检验掌握度',
    ]
  }
  return [
    '帮我梳理当前内容的重点',
    '给我一个分步解题提示',
    '总结这个知识点常见易错点',
    '出两道变式题帮我巩固',
  ]
}

function formatAssistantLabel(
  message: CopilotMessageOut,
  modelLabels: Record<number, string>,
): string {
  const tracked = modelLabels[message.id]
  if (tracked) return tracked
  if (message.mode === 'demo_engine') return '演示引擎'
  if (message.mode === 'chatgpt_oauth' || message.mode === 'codex_cli')
    return 'ChatGPT'
  if (message.mode === 'live_llm' || !message.mode) return 'AI 导师'
  return message.mode
}

function WebResourceCards({ items }: { items: WebResourceItem[] }) {
  if (!items.length) return null
  return (
    <div className="mt-3 space-y-2 border-t border-[var(--line)] pt-3">
      <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--muted)]">
        <Globe size={14} className="text-[var(--indigo)]" />
        <span>联网参考资料（{items.length}）</span>
      </div>
      <div className="grid gap-2">
        {items.map((item) => (
          <a
            key={item.url}
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group block rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2.5 transition-colors hover:border-[var(--indigo)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {item.kind === 'video' ? (
                  <PlayCircle
                    size={15}
                    className="shrink-0 text-[var(--vermilion)]"
                  />
                ) : (
                  <Globe size={14} className="shrink-0 text-[var(--indigo)]" />
                )}
                <span className="truncate text-[13.5px] font-medium text-[var(--ink)] group-hover:text-[var(--indigo)]">
                  {item.title}
                </span>
              </div>
              <ExternalLink
                size={13}
                className="mt-0.5 shrink-0 text-[var(--muted)] group-hover:text-[var(--indigo)]"
              />
            </div>
            {(item.source || item.duration || item.snippet) && (
              <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-[var(--muted)]">
                {[
                  item.source,
                  item.author && item.author !== item.source ? item.author : '',
                  item.duration,
                  item.snippet,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </a>
        ))}
      </div>
    </div>
  )
}

function ProgressPanel({
  running,
  elapsedSec,
  steps,
  thoughtText,
  expanded,
  onToggle,
  onStop,
}: {
  running: boolean
  elapsedSec: number
  steps: LiveStep[]
  thoughtText: string
  expanded: boolean
  onToggle: () => void
  onStop?: () => void
}) {
  const thoughtRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = thoughtRef.current
    if (!el || !expanded) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    if (nearBottom) el.scrollTop = el.scrollHeight
  }, [thoughtText, expanded])

  const summary = thoughtText.trim()
  const seconds = elapsedSec.toFixed(1)

  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/60 px-3 py-2 text-[13px] leading-6 text-[var(--ink-2)]">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="flex min-w-0 items-center gap-2 py-0.5 text-left font-medium text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer tabular-nums"
        >
          {running ? (
            <Loader2
              size={14}
              strokeWidth={1.8}
              className="shrink-0 motion-safe:animate-spin text-[var(--emerald)]"
            />
          ) : (
            <Check size={14} className="shrink-0 text-[var(--emerald)]" />
          )}
          <span className="truncate">
            思考与检索步骤 · {seconds}s
          </span>
          <ChevronRight
            size={14}
            className={
              'shrink-0 text-[var(--muted)] motion-safe:transition-transform ' +
              (expanded ? 'rotate-90' : '')
            }
          />
        </button>

        {running && onStop && (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 py-0.5 text-[13px] text-[var(--ink-2)] hover:border-[var(--crimson)] hover:text-[var(--crimson)] cursor-pointer"
          >
            <Square size={11} className="fill-current" />
            <span>停止生成</span>
          </button>
        )}
      </div>

      {expanded && (steps.length > 0 || summary) && (
        <div className="mt-2 space-y-2 border-l-2 border-[var(--line-strong)] pl-3 [overflow-wrap:anywhere]">
          {steps.length > 0 && (
            <ol className="space-y-1.5">
              {steps.map((step, idx) => {
                const isActive = running && idx === steps.length - 1
                const liveDur = Math.max(0, elapsedSec - step.startedAt)
                const finalDur =
                  typeof step.duration_s === 'number' ? step.duration_s : null

                return (
                  <li
                    key={`${step.stage}-${idx}`}
                    className="flex items-center gap-2 text-[13px]"
                  >
                    {isActive ? (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--emerald)] animate-pulse" />
                    ) : (
                      <Check
                        size={13}
                        className="shrink-0 text-[var(--emerald)]"
                      />
                    )}
                    <span
                      className={
                        isActive
                          ? 'font-medium text-[var(--ink)]'
                          : 'text-[var(--muted)]'
                      }
                    >
                      <MathText text={step.label} />
                    </span>
                    {isActive ? (
                      <span className="shrink-0 text-[13px] tabular-nums text-[var(--emerald)]">
                        {liveDur.toFixed(1)}s
                      </span>
                    ) : finalDur !== null && finalDur >= 0.1 ? (
                      <span className="shrink-0 text-[13px] tabular-nums text-[var(--muted)]">
                        {finalDur.toFixed(1)}s
                      </span>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          )}
          {summary && (
            <div
              ref={thoughtRef}
              className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[var(--surface)] px-3 py-2 text-[13px] leading-6 text-[var(--muted)]"
            >
              <MathText text={summary} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function CopilotDrawer({ page }: { page: string }) {
  const { user, provinces, notify } = useWorkspace()
  const location = useLocation()

  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState<CopilotMessageOut[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [error, setError] = useState('')
  const [subject, setSubject] = useState<CopilotSubject>()

  // Session-only model override (initialized from /api/llm/catalog active model)
  const [sessionModel, setSessionModel] = useState<SessionModelState | null>(null)
  const [hasManualOverride, setHasManualOverride] = useState(false)

  // Context & web search controls
  const [contextAttached, setContextAttached] = useState(true)
  const [selectedText, setSelectedText] = useState('')
  const [useWebSearch, setUseWebSearch] = useState(false)

  // Live streaming state
  const [streamText, setStreamText] = useState('')
  const [streamThinking, setStreamThinking] = useState('')
  const [streamSteps, setStreamSteps] = useState<LiveStep[]>([])
  const [streamElapsed, setStreamElapsed] = useState(0)
  const [streamWebResults, setStreamWebResults] = useState<WebResourceItem[]>([])
  const [streamModelLabel, setStreamModelLabel] = useState('AI 导师')
  const [progressExpanded, setProgressExpanded] = useState(true)

  // Per-message metadata in this session (model label, web resource cards, collapsible steps)
  const [modelLabelsById, setModelLabelsById] = useState<Record<number, string>>({})
  const [webResultsById, setWebResultsById] = useState<Record<number, WebResourceItem[]>>({})
  const [turnMetaById, setTurnMetaById] = useState<Record<number, CompletedTurnMeta>>({})
  const [expandedMetaIds, setExpandedMetaIds] = useState<Record<number, boolean>>({})

  const lockRef = useRef(false)
  const historyFetchSeqRef = useRef(0)
  const conversationGenRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const feedRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<number | null>(null)

  const region = provinces.find((p) => p.code === user.province_code)?.name
  const pageLabel = useMemo(
    () => resolvePageLabel(location.pathname, location.search, page),
    [location.pathname, location.search, page],
  )
  const quickPrompts = useMemo(
    () => resolveQuickPrompts(user.role, location.pathname, location.search),
    [user.role, location.pathname, location.search],
  )

  const fullContextString = useMemo(() => {
    if (!contextAttached) return ''
    return [pageLabel, region, location.pathname, location.search]
      .filter(Boolean)
      .join(' ')
      .slice(0, 128)
  }, [contextAttached, pageLabel, region, location.pathname, location.search])

  const syncCatalogAndHistory = useCallback(async () => {
    const fetchSeq = ++historyFetchSeqRef.current
    const reqGen = ++conversationGenRef.current
    setLoadingHistory(true)
    setError('')
    try {
      const [histRes, catRes] = await Promise.allSettled([
        api.get<CopilotMessageOut[]>('/api/copilot/history'),
        api.get<LLMCatalog>('/api/llm/catalog'),
      ])
      if (histRes.status === 'fulfilled') {
        const fetched = histRes.value.data
        if (reqGen === conversationGenRef.current) {
          setMessages((prev) => {
            if (reqGen !== conversationGenRef.current) return prev
            if (!lockRef.current) return fetched
            const fetchedIds = new Set(fetched.map((m) => m.id))
            const preserved = prev.filter((m) => m.id < 0 || !fetchedIds.has(m.id))
            return [...fetched, ...preserved]
          })
        }
      } else if (reqGen === conversationGenRef.current) {
        setError(errorMessage(histRes.reason))
      }
      if (catRes.status === 'fulfilled') {
        const cat = catRes.value.data
        const active = cat.active
        if (!hasManualOverride) {
          if (active && active.source !== 'unconfigured') {
            const matched = cat.models.find(
              (m) =>
                m.provider === active.provider &&
                m.model_id === active.model_name,
            )
            setSessionModel({
              provider: active.provider,
              model_name: active.model_name,
              label: matched?.label || active.model_name,
              reasoning_effort: active.reasoning_effort || 'medium',
            })
          } else {
            setSessionModel(null)
          }
        }
      }
    } finally {
      if (fetchSeq === historyFetchSeqRef.current) {
        setLoadingHistory(false)
      }
    }
  }, [hasManualOverride])

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const sendMessage = useCallback(
    async (
      rawText: string,
      opts?: { subject?: CopilotSubject; selectedTextOverride?: string },
    ) => {
      const trimmed = rawText.trim()
      if (!trimmed || lockRef.current) return

      lockRef.current = true
      conversationGenRef.current += 1
      setError('')
      setStreaming(true)
      setStreamText('')
      setStreamThinking('')
      setStreamSteps([])
      setStreamElapsed(0)
      setStreamWebResults([])
      setProgressExpanded(true)
      setStreamModelLabel(
        sessionModel?.model_name || sessionModel?.label || 'AI 导师',
      )

      const tempUserId = -Date.now()
      const optimisticUser: CopilotMessageOut = {
        id: tempUserId,
        role: 'user',
        content: trimmed,
        page_context: fullContextString,
        mode: 'user',
        created_at: new Date().toISOString(),
      }
      setMessages((prev) => [...prev, optimisticUser])
      setDraft('')

      const controller = new AbortController()
      abortRef.current = controller

      const startedMs = performance.now()
      stopTimer()
      timerRef.current = window.setInterval(() => {
        setStreamElapsed(
          Math.max(0, Math.round((performance.now() - startedMs) / 100) / 10),
        )
      }, 100)

      let accumulatedText = ''
      let accumulatedThinking = ''
      let accumulatedSteps: LiveStep[] = []
      let accumulatedWebItems: WebResourceItem[] = []
      let completedMessage: CopilotMessageOut | null = null
      let completedModelLabel =
        sessionModel?.model_name || sessionModel?.label || 'AI 导师'
      let streamErrorMessage = ''

      const activeSelectedText = (
        opts?.selectedTextOverride ?? selectedText
      ).trim()

      const payload: Record<string, unknown> = {
        message: trimmed,
        page_context: fullContextString,
        use_web_search: useWebSearch,
      }
      const effectiveSubject = opts?.subject ?? subject
      if (effectiveSubject) payload.subject = effectiveSubject
      if (contextAttached && location.pathname) {
        payload.route_path = location.pathname + location.search
      }
      if (activeSelectedText) {
        payload.selected_text = activeSelectedText.slice(0, 2000)
      }
      if (sessionModel?.provider) {
        payload.provider = sessionModel.provider
        payload.model_name = sessionModel.model_name
        payload.reasoning_effort = sessionModel.reasoning_effort
      }

      try {
        await postSSE('/api/copilot/stream', payload, {
          signal: controller.signal,
          onEvent: (event, data) => {
            const nowSec =
              typeof data.elapsed_s === 'number'
                ? data.elapsed_s
                : Math.max(
                    0,
                    Math.round((performance.now() - startedMs) / 100) / 10,
                  )

            if (event === 'status') {
              if (typeof data.model_label === 'string' && data.model_label.trim()) {
                completedModelLabel = data.model_label.trim()
                setStreamModelLabel(completedModelLabel)
              }
              const stage = String(data.stage || 'status')
              const label = String(data.label || '正在处理…')
              const prev = accumulatedSteps
              const last = prev[prev.length - 1]
              if (last && last.stage === stage && last.label === label) return
              const updated = prev.map((s, idx) =>
                idx === prev.length - 1 && typeof s.duration_s !== 'number'
                  ? { ...s, duration_s: Math.max(0, nowSec - s.startedAt) }
                  : s,
              )
              accumulatedSteps = [
                ...updated,
                { stage, label, startedAt: nowSec },
              ]
              setStreamSteps(accumulatedSteps)
              return
            }

            if (event === 'web_results') {
              const parsed = parseWebItems(data.items)
              accumulatedWebItems = parsed
              setStreamWebResults(parsed)
              return
            }

            if (event === 'thinking') {
              const chunk = String(data.text || '')
              if (chunk) {
                accumulatedThinking += chunk
                setStreamThinking(accumulatedThinking)
              }
              return
            }

            if (event === 'delta') {
              const chunk = String(data.text || '')
              if (chunk) {
                accumulatedText += chunk
                setStreamText(accumulatedText)
              }
              return
            }

            if (event === 'ping') {
              if (typeof data.elapsed_s === 'number') {
                setStreamElapsed(data.elapsed_s)
              }
              return
            }

            if (event === 'error') {
              streamErrorMessage = String(
                data.message || 'AI 导师调用失败，请稍后重试。',
              )
              return
            }

            if (event === 'done') {
              const rawMsg = data.message as CopilotMessageOut | undefined
              if (rawMsg && typeof rawMsg.id === 'number') {
                completedMessage = rawMsg
              }
              if (typeof data.model_label === 'string' && data.model_label.trim()) {
                completedModelLabel = data.model_label.trim()
              }
              setStreamElapsed(nowSec)
            }
          },
        })

        const finalElapsed = Math.max(
          0,
          Math.round((performance.now() - startedMs) / 100) / 10,
        )
        const finalizedSteps = accumulatedSteps.map((s, idx) =>
          idx === accumulatedSteps.length - 1 && typeof s.duration_s !== 'number'
            ? { ...s, duration_s: Math.max(0, finalElapsed - s.startedAt) }
            : s,
        )

        if (streamErrorMessage) {
          setError(streamErrorMessage)
          if (!accumulatedText.trim()) {
            setMessages((prev) => prev.filter((m) => m.id !== tempUserId))
            setDraft(trimmed)
          }
          return
        }

        if (completedMessage) {
          const doneMsg: CopilotMessageOut = completedMessage
          conversationGenRef.current += 1
          setMessages((prev) => [...prev, doneMsg])
          setModelLabelsById((prev) => ({
            ...prev,
            [doneMsg.id]: completedModelLabel,
          }))
          if (accumulatedWebItems.length > 0) {
            setWebResultsById((prev) => ({
              ...prev,
              [doneMsg.id]: accumulatedWebItems,
            }))
          }
          if (finalizedSteps.length > 0 || accumulatedThinking.trim()) {
            setTurnMetaById((prev) => ({
              ...prev,
              [doneMsg.id]: {
                elapsedSec: finalElapsed,
                steps: finalizedSteps,
                thoughtText: accumulatedThinking,
              },
            }))
          }
          setSelectedText('')
        } else if (accumulatedText.trim()) {
          const fallbackId = -(Date.now() + 1)
          const fallbackMsg: CopilotMessageOut = {
            id: fallbackId,
            role: 'assistant',
            content: accumulatedText.trim(),
            page_context: fullContextString,
            mode: sessionModel?.provider || 'live_llm',
            created_at: new Date().toISOString(),
          }
          conversationGenRef.current += 1
          setMessages((prev) => [...prev, fallbackMsg])
          setModelLabelsById((prev) => ({
            ...prev,
            [fallbackId]: completedModelLabel,
          }))
          if (accumulatedWebItems.length > 0) {
            setWebResultsById((prev) => ({
              ...prev,
              [fallbackId]: accumulatedWebItems,
            }))
          }
          setSelectedText('')
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== tempUserId))
          setDraft(trimmed)
        }
      } catch (err) {
        const aborted =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        if (aborted) {
          const finalElapsed = Math.max(
            0,
            Math.round((performance.now() - startedMs) / 100) / 10,
          )
          if (accumulatedText.trim()) {
            const stoppedId = -(Date.now() + 2)
            conversationGenRef.current += 1
            setMessages((prev) => [
              ...prev,
              {
                id: stoppedId,
                role: 'assistant',
                content: accumulatedText.trim(),
                page_context: fullContextString,
                mode: sessionModel?.provider || 'live_llm',
                created_at: new Date().toISOString(),
              },
            ])
            setModelLabelsById((prev) => ({
              ...prev,
              [stoppedId]: completedModelLabel,
            }))
            if (accumulatedWebItems.length > 0) {
              setWebResultsById((prev) => ({
                ...prev,
                [stoppedId]: accumulatedWebItems,
              }))
            }
            if (accumulatedSteps.length > 0 || accumulatedThinking.trim()) {
              setTurnMetaById((prev) => ({
                ...prev,
                [stoppedId]: {
                  elapsedSec: finalElapsed,
                  steps: accumulatedSteps,
                  thoughtText: accumulatedThinking,
                },
              }))
            }
          } else {
            setMessages((prev) => prev.filter((m) => m.id !== tempUserId))
            setDraft(trimmed)
          }
        } else {
          setError(errorMessage(err))
          if (!accumulatedText.trim()) {
            setMessages((prev) => prev.filter((m) => m.id !== tempUserId))
            setDraft(trimmed)
          }
        }
      } finally {
        stopTimer()
        abortRef.current = null
        lockRef.current = false
        setStreaming(false)
        setStreamText('')
        setStreamThinking('')
        setStreamSteps([])
        setStreamWebResults([])
      }
    },
    [
      contextAttached,
      fullContextString,
      location.pathname,
      location.search,
      selectedText,
      sessionModel,
      stopTimer,
      subject,
      useWebSearch,
    ],
  )

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      if (!nextOpen) {
        abortRef.current?.abort()
      }
    },
    [],
  )

  useEffect(() => {
    if (open) {
      void syncCatalogAndHistory()
    }
  }, [open, syncCatalogAndHistory])

  useEffect(() => {
    function launch(event: Event) {
      const detail = (event as CustomEvent<LaunchDetail>).detail || {}
      const pageSelection =
        detail.selectedText ??
        (typeof window !== 'undefined'
          ? window.getSelection()?.toString().trim() || ''
          : '')
      const safeSelection =
        pageSelection.length >= 4 ? pageSelection.slice(0, 1000) : ''

      setOpen(true)
      if (detail.subject) setSubject(detail.subject)
      if (safeSelection) setSelectedText(safeSelection)

      if (detail.prompt && !lockRef.current) {
        const cleanPrompt = detail.prompt.slice(0, 3000)
        void sendMessage(cleanPrompt, {
          subject: detail.subject,
          selectedTextOverride: safeSelection,
        })
      }
    }
    window.addEventListener('zhixu:copilot', launch)
    return () => {
      window.removeEventListener('zhixu:copilot', launch)
    }
  }, [sendMessage])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      stopTimer()
    }
  }, [stopTimer])

  // Auto-scroll gently when near bottom
  useEffect(() => {
    if (!open) return
    const el = feedRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (nearBottom || streaming) {
      bottomRef.current?.scrollIntoView({ block: 'end' })
    }
  }, [open, messages, streamText, streamThinking, streamSteps, streaming])

  // Re-attach page context & clear subject filter when navigating to a new route
  useEffect(() => {
    setSubject(undefined)
    setContextAttached(true)
  }, [location.pathname, location.search])

  async function handleClear() {
    if (streaming || loadingHistory || !messages.length) return
    const ok = await confirmAction({
      title: '清空全部对话记录？',
      description: '当前 AI 导师历史消息将被清空，之后可随时重新提问。',
      confirmLabel: '确认清空',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!ok) return
    setError('')
    try {
      await api.delete('/api/copilot/history')
      conversationGenRef.current += 1
      setMessages([])
      setModelLabelsById({})
      setWebResultsById({})
      setTurnMetaById({})
      setExpandedMetaIds({})
      notify('已清空对话记录')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const handleSend = () => {
    if (draft.trim() && !streaming) {
      void sendMessage(draft)
    }
  }

  return (
    <SpatialDrawer
      open={open}
      onOpenChange={handleOpenChange}
      direction="right"
      title="AI 导师"
      className="orrery-drawer-content--legacy"
      bodyClassName="!flex !flex-col !overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        {/* Compact toolbar: session-level ModelSwitcher + clear history */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <ModelSwitcher
            align="down"
            compact
            sessionOverride={{
              provider: sessionModel?.provider || '',
              model_name: sessionModel?.model_name || '',
              reasoning_effort: sessionModel?.reasoning_effort || 'medium',
              onSelect: (next) => {
                setHasManualOverride(true)
                setSessionModel(next)
              },
            }}
          />

          <TactileButton
            variant="ghost"
            size="xs"
            className="!text-[13px]"
            disabled={streaming || loadingHistory || !messages.length}
            iconLeft={<Trash2 size={14} />}
            onClick={() => void handleClear()}
          >
            清空记录
          </TactileButton>
        </div>

        {/* Conversation feed */}
        <div
          ref={feedRef}
          className="dialog-feed min-h-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3.5"
          role="log"
          aria-live="polite"
          data-scroll-area="true"
        >
          {loadingHistory && !messages.length && !streaming && <Loading />}

          {!loadingHistory && !messages.length && !streaming && (
            <div className="empty-state py-8">
              <MessageCircle size={24} className="text-[var(--indigo)]" />
              <strong className="text-[16px] font-semibold text-[var(--ink)]">
                随时问我任何数理化问题
              </strong>
              <span className="text-[14px] leading-6 text-[var(--muted)]">
                发来一道题、一段概念疑问，或直接点下方快捷问题开始。
              </span>
            </div>
          )}

          {messages.map((m) => {
            const isUser = m.role === 'user'
            const assistantLabel = isUser
              ? '我'
              : formatAssistantLabel(m, modelLabelsById)
            const turnMeta = !isUser ? turnMetaById[m.id] : undefined
            const turnWebItems = !isUser ? webResultsById[m.id] : undefined
            const metaOpen = Boolean(expandedMetaIds[m.id])

            return (
              <article
                key={m.id}
                className={
                  isUser
                    ? 'from-me text-[15px] leading-[1.72] text-[var(--ink)]'
                    : 'rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-[var(--ink)]'
                }
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[13px] font-medium text-[var(--muted)]">
                  <span>{assistantLabel}</span>
                </div>

                {turnMeta && (
                  <div className="mb-2.5">
                    <ProgressPanel
                      running={false}
                      elapsedSec={turnMeta.elapsedSec}
                      steps={turnMeta.steps}
                      thoughtText={turnMeta.thoughtText}
                      expanded={metaOpen}
                      onToggle={() =>
                        setExpandedMetaIds((prev) => ({
                          ...prev,
                          [m.id]: !prev[m.id],
                        }))
                      }
                    />
                  </div>
                )}

                <MarkdownMath
                  markdown={m.content}
                  className="!text-[15.5px] !leading-[1.78]"
                />

                {turnWebItems && turnWebItems.length > 0 && (
                  <WebResourceCards items={turnWebItems} />
                )}
              </article>
            )
          })}

          {streaming && (
            <article className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-[var(--ink)]">
              <div className="mb-2 flex items-center justify-between gap-2 text-[13px] font-medium text-[var(--muted)]">
                <span>{streamModelLabel}</span>
              </div>

              <div className="mb-2.5">
                <ProgressPanel
                  running
                  elapsedSec={streamElapsed}
                  steps={streamSteps}
                  thoughtText={streamThinking}
                  expanded={progressExpanded}
                  onToggle={() => setProgressExpanded((v) => !v)}
                  onStop={stopStreaming}
                />
              </div>

              {streamText ? (
                <MarkdownMath
                  markdown={streamText}
                  streaming
                  className="!text-[15.5px] !leading-[1.78]"
                />
              ) : (
                <p className="text-[15px] leading-7 text-[var(--muted)]">
                  正在组织思路…
                </p>
              )}

              {streamWebResults.length > 0 && (
                <WebResourceCards items={streamWebResults} />
              )}
            </article>
          )}

          <div ref={bottomRef} />
        </div>

        {error && <ErrorNotice error={error} />}

        {/* Route + Role-keyed quick prompts (shown before first turn so active chat has full reading height) */}
        {!streaming && messages.length === 0 && (
          <div className="flex shrink-0 flex-wrap gap-1.5">
            {quickPrompts.map((chip) => (
              <button
                type="button"
                className="chip !text-[13px] !py-1.5 !px-3 cursor-pointer"
                disabled={streaming}
                key={chip}
                onClick={() => void sendMessage(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
        )}

        {/* Context chip + optional selected text chip */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {contextAttached ? (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-[var(--surface-2)] px-2.5 py-1 text-[13px] text-[var(--ink-2)]">
                <Compass size={14} className="shrink-0 text-[var(--indigo)]" />
                <span className="truncate max-w-[210px]">
                  关联当前页面：{pageLabel}
                </span>
                <button
                  type="button"
                  disabled={streaming}
                  aria-label="取消关联当前页面"
                  title="取消关联当前页面"
                  onClick={() => setContextAttached(false)}
                  className="ml-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X size={13} />
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={streaming}
                onClick={() => setContextAttached(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[var(--line-strong)] px-2.5 py-1 text-[13px] text-[var(--muted)] hover:border-[var(--indigo)] hover:text-[var(--ink)] cursor-pointer"
              >
                <Compass size={14} />
                <span>重新关联：{pageLabel}</span>
              </button>
            )}

            {selectedText && (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-[var(--surface-2)] px-2.5 py-1 text-[13px] text-[var(--ink-2)]">
                <Quote size={13} className="shrink-0 text-[var(--brass)]" />
                <span className="truncate max-w-[170px]">
                  引用：{selectedText}
                </span>
                <button
                  type="button"
                  disabled={streaming}
                  aria-label="移除引用片段"
                  title="移除引用片段"
                  onClick={() => setSelectedText('')}
                  className="ml-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X size={13} />
                </button>
              </span>
            )}
          </div>

          <button
            type="button"
            aria-pressed={useWebSearch}
            disabled={streaming}
            onClick={() => setUseWebSearch((v) => !v)}
            className={
              'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13px] font-medium transition-colors cursor-pointer ' +
              (useWebSearch
                ? 'border-[var(--indigo)] bg-[var(--indigo-soft)] text-[var(--indigo)]'
                : 'border-[var(--line-strong)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--brass)] hover:text-[var(--ink)]')
            }
            title={
              useWebSearch
                ? '已开启联网查资料，点击关闭'
                : '开启后自动检索最新讲解与视频资料'
            }
          >
            <Globe size={14} className="shrink-0" />
            <span>联网查资料</span>
          </button>
        </div>

        {/* Composer */}
        <div className="chatbox shrink-0">
          <textarea
            placeholder="输入你的问题，Enter 发送，Shift + Enter 换行"
            aria-label="向 AI 导师提问"
            rows={2}
            disabled={streaming}
            maxLength={3000}
            value={draft}
            className="text-[15px] leading-6 text-[var(--ink)] placeholder:text-[var(--muted)]"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSend()
              }
            }}
          />

          {streaming ? (
            <TactileButton
              variant="danger"
              size="sm"
              className="!text-[13.5px] shrink-0"
              onClick={stopStreaming}
              aria-label="停止生成"
              iconLeft={<Square size={12} className="fill-current" />}
            >
              停止生成
            </TactileButton>
          ) : (
            <TactileButton
              variant="primary"
              size="sm"
              className="!text-[13.5px] shrink-0"
              disabled={!draft.trim()}
              onClick={handleSend}
              aria-label="发送"
              iconLeft={<Send size={14} />}
            >
              发送
            </TactileButton>
          )}
        </div>
      </div>
    </SpatialDrawer>
  )
}
