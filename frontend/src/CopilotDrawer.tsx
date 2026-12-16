import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Send, Settings2, Sparkles, Trash2 } from 'lucide-react'
import { api, errorMessage } from './api'
import { SpatialDrawer, TactileButton, confirmAction } from './design'
import { ErrorNotice, Loading, useWorkspace } from './ui'
import { MarkdownMath } from './MarkdownMath'
import type { CopilotChatRequest, CopilotMessageOut, LLMConfigOut } from './types'

type Prompt = { prompt?: string; subject?: CopilotChatRequest['subject'] }

export function askCopilot(prompt?: string, subject?: Prompt['subject']) {
  window.dispatchEvent(
    new CustomEvent<Prompt>('zhixu:copilot', { detail: { prompt, subject } }),
  )
}

const prompts: Record<string, string[]> = {
  备考总控台: [
    '安排今天的复习顺序',
    '怎样提高做题正确率？',
    '推荐一套诊断测验',
    '如何分配三科时间？',
  ],
  全国考情地图: [
    '分析我的考区',
    '对比两种新课标卷',
    '整理物理高频考点',
    '数学压轴题怎么复习？',
  ],
  交互知识图谱: [
    '梳理知识点之间的联系',
    '推荐数学先修章节',
    '如何复习电磁感应？',
    '用思维导图整理化学平衡',
  ],
  讲义与笔记工作台: [
    '提炼讲义要点',
    '整理公式适用条件',
    '帮我做自测闪卡',
    '推荐笔记结构',
  ],
  智能错题本: [
    '帮我归纳错因',
    '出一道同类变式题',
    '如何检查计算错误？',
    '制定错题复盘计划',
  ],
  'AI 识题与刷题': [
    '如何从题干提取条件？',
    '给我一个解题提示',
    '电磁感应怎么建模？',
    '怎样检验结果？',
  ],
  真题与专题测验: [
    '如何分配答题时间？',
    '简答题怎么写步骤？',
    '给我审题清单',
    '如何复盘本次测验？',
  ],
}

export default function CopilotDrawer({ page }: { page: string }) {
  const { settings, user, provinces, notify } = useWorkspace()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState<CopilotMessageOut[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [live, setLive] = useState<boolean>()
  const [subject, setSubject] = useState<Prompt['subject']>()
  const lock = useRef(false)
  const bottom = useRef<HTMLDivElement>(null)
  const region = provinces.find((p) => p.code === user.province_code)?.name
  const context = [page, region, location.pathname, location.search]
    .join(' ')
    .slice(0, 128)

  const run = useCallback(
    async (kind: 'read' | 'clear' | 'send', text = '', sub?: Prompt['subject']) => {
      if (lock.current) return
      lock.current = true
      setError('')
      setBusy(kind)
      try {
        if (kind === 'clear') {
          await api.delete('/api/copilot/history')
          setMessages([])
          notify('已清空伴学助教对话记录')
          return
        }
        if (kind === 'send') {
          const body: CopilotChatRequest = {
            message: text.trim(),
            page_context: context,
            subject: sub,
          }
          const { data } = await api.post<CopilotMessageOut>(
            '/api/copilot/chat',
            body,
          )
          setMessages((old) => [
            ...old,
            { ...data, id: -data.id, role: 'user', content: text },
            data,
          ])
          setDraft('')
          setLive(data.mode === 'live_llm')
        } else {
          const { data } = await api.get<LLMConfigOut>('/api/llm/config')
          setLive(data.source !== 'unconfigured')
        }
        setMessages(
          (await api.get<CopilotMessageOut[]>('/api/copilot/history')).data,
        )
      } catch (e) {
        setError(errorMessage(e))
      } finally {
        lock.current = false
        setBusy('')
      }
    },
    [context, notify],
  )

  useEffect(() => {
    function launch(event: Event) {
      const { prompt, subject: nextSub } =
        (event as CustomEvent<Prompt>).detail || {}
      setOpen(true)
      if (prompt && !lock.current) {
        setSubject(nextSub)
        setDraft(prompt.slice(0, 3000))
        void run('send', prompt.slice(0, 3000), nextSub)
      } else if (!open) {
        void run('read')
      }
    }
    window.addEventListener('zhixu:copilot', launch)
    return () => {
      window.removeEventListener('zhixu:copilot', launch)
    }
  }, [open, run])

  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [open, messages, busy])

  useEffect(() => setSubject(undefined), [location.pathname])

  const chips =
    prompts[page] ||
    ['推荐备课思路', '设计分层练习', '如何细化采分点？', '分析常见失分原因'].map(
      (x) => page + ' · ' + x,
    )

  const send = () => {
    if (draft.trim()) void run('send', draft, subject)
  }

  async function handleClear() {
    if (busy || !messages.length) return
    const ok = await confirmAction({
      title: '清空全部助教对话记录？',
      description: '当前伴学助教历史消息将被移除，后续可随时重新提问。',
      confirmLabel: '确认清空',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (ok) void run('clear')
  }

  return (
    <SpatialDrawer
      open={open}
      onOpenChange={setOpen}
      direction="right"
      sectionMarker="§ 伴学助教"
      title="Orrery 伴学助教"
      description={`当前语境：${page}${region ? ` · ${region}` : ''}`}
      className="orrery-drawer-content--legacy"
      bodyClassName="!flex !flex-col !overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3.5">
        <div className="flex shrink-0 items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            className={
              (live ? 'badge teal' : 'badge blue') +
              ' cursor-pointer hover:opacity-90 transition-opacity'
            }
            onClick={() => {
              setOpen(false)
              settings('model')
            }}
          >
            {live ? <Sparkles size={13} /> : <Settings2 size={13} />}
            {live === undefined
              ? '模型与连接设置'
              : live
                ? '已连接外部模型'
                : '演示引擎 · 配置模型'}
          </button>

          <TactileButton
            variant="ghost"
            size="xs"
            disabled={!!busy || !messages.length}
            iconLeft={<Trash2 size={13} />}
            onClick={() => void handleClear()}
          >
            清空记录
          </TactileButton>
        </div>

        <div
          className="dialog-feed min-h-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-3"
          role="log"
          data-scroll-area="true"
        >
          {!messages.length && !busy && (
            <div className="empty-state">
              <Sparkles size={22} className="text-[var(--indigo)]" />
              <strong>正在陪你研习「{page}」</strong>
              <span>发来一道题，或从下方快捷思路开始提问。</span>
            </div>
          )}

          {messages.map((m) => {
            const isUser = m.role === 'user'
            return (
              <article
                key={m.id}
                className={
                  isUser
                    ? 'from-me text-[var(--ink)]'
                    : 'rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 text-[var(--ink)]'
                }
              >
                <small className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">
                  {isUser
                    ? '我'
                    : 'Orrery · ' +
                      (m.mode === 'demo_engine' ? '演示引擎' : '伴学助教')}
                </small>
                <MarkdownMath markdown={m.content} />
              </article>
            )
          })}

          {busy === 'send' ? (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 text-xs text-[var(--muted)]">
              正在推导…
            </div>
          ) : (
            busy && <Loading />
          )}
          <div ref={bottom} />
        </div>

        {error && <ErrorNotice error={error} />}

        <div className="flex shrink-0 flex-wrap gap-1.5">
          {chips.map((chip) => (
            <button
              type="button"
              className="chip"
              disabled={!!busy}
              key={chip}
              onClick={() => {
                setDraft(chip)
                void run('send', chip, subject)
              }}
            >
              {chip}
            </button>
          ))}
        </div>

        <div className="chatbox shrink-0">
          <textarea
            placeholder="输入问题，Enter 发送，Shift + Enter 换行"
            aria-label="向助教提问"
            rows={2}
            disabled={!!busy}
            maxLength={3000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
          />
          <TactileButton
            variant="primary"
            size="sm"
            disabled={!!busy || !draft.trim()}
            loading={busy === 'send'}
            onClick={send}
            aria-label="发送"
            iconLeft={<Send size={14} />}
          />
        </div>
      </div>
    </SpatialDrawer>
  )
}
