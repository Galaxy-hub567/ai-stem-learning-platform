import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Send, Sparkles, Trash2 } from 'lucide-react'
import { api, errorMessage } from './api'
import { ErrorNotice, Loading, Modal, useWorkspace } from './ui'
import { MarkdownMath } from './MarkdownMath'
import type { CopilotChatRequest, CopilotMessageOut, LLMConfigOut } from './types'

type Prompt = { prompt?: string; subject?: CopilotChatRequest['subject'] }
export function askCopilot(prompt?: string, subject?: Prompt['subject']) {
  window.dispatchEvent(new CustomEvent<Prompt>('zhixu:copilot', { detail: { prompt, subject } }))
}
const prompts: Record<string, string[]> = {
  备考总控台: ['安排今天的复习顺序', '怎样提高做题正确率？', '推荐一套诊断测验', '如何分配三科时间？'],
  全国考情地图: ['分析我的考区', '对比两种新课标卷', '整理物理高频考点', '数学压轴题怎么复习？'],
  交互知识图谱: ['梳理知识点之间的联系', '推荐数学先修章节', '如何复习电磁感应？', '用思维导图整理化学平衡'],
  讲义与笔记工作台: ['提炼讲义要点', '整理公式适用条件', '帮我做自测闪卡', '推荐笔记结构'],
  智能错题本: ['帮我归纳错因', '出一道同类变式题', '如何检查计算错误？', '制定错题复盘计划'],
  'AI 识题与刷题': ['如何从题干提取条件？', '给我一个解题提示', '电磁感应怎么建模？', '怎样检验结果？'],
  真题与专题测验: ['如何分配答题时间？', '简答题怎么写步骤？', '给我审题清单', '如何复盘本次测验？'],
}
export default function CopilotDrawer({ page }: { page: string }) {
  const { settings, user, provinces } = useWorkspace()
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
  const context = [page, region, location.pathname, location.search].join(' ').slice(0, 128)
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
          return
        }
        if (kind === 'send') {
          const body: CopilotChatRequest = { message: text.trim(), page_context: context, subject: sub }
          const { data } = await api.post<CopilotMessageOut>('/api/copilot/chat', body)
          setMessages((old) => [...old, { ...data, id: -data.id, role: 'user', content: text }, data])
          setDraft('')
          setLive(data.mode === 'live_llm')
        } else {
          const { data } = await api.get<LLMConfigOut>('/api/llm/config')
          setLive(data.source !== 'unconfigured')
        }
        setMessages((await api.get<CopilotMessageOut[]>('/api/copilot/history')).data)
      } catch (e) {
        setError(errorMessage(e))
      } finally {
        lock.current = false
        setBusy('')
      }
    },
    [context],
  )
  useEffect(() => {
    function launch(event: Event) {
      const { prompt, subject } = (event as CustomEvent<Prompt>).detail || {}
      setOpen(true)
      if (prompt && !lock.current) {
        setSubject(subject)
        setDraft(prompt.slice(0, 3000))
        void run('send', prompt.slice(0, 3000), subject)
      } else if (!open) void run('read')
    }
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!e.repeat) open ? setOpen(false) : askCopilot()
      }
    }
    window.addEventListener('zhixu:copilot', launch)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('zhixu:copilot', launch)
      window.removeEventListener('keydown', key)
    }
  }, [open, run])
  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [open, messages, busy])
  useEffect(() => setSubject(undefined), [location.pathname])
  if (!open) return null
  const chips =
    prompts[page] ||
    ['推荐备课思路', '设计分层练习', '如何细化采分点？', '分析常见失分原因'].map((x) => page + ' · ' + x)
  const send = () => {
    if (draft.trim()) void run('send', draft, subject)
  }
  return (
    <Modal title="Orrery 伴学助教" drawer onClose={() => setOpen(false)}>
      <div className="copilot">
        <div className="row justify-between">
          <button
            className="badge blue"
            onClick={() => {
              setOpen(false)
              settings('model')
            }}
          >
            <Sparkles size={15} />
            {live === undefined ? '查看模型设置' : live ? '实时大模型' : '演示引擎 · 接入个人 API Key'}
          </button>
          <button
            className="btn ghost text-xs"
            disabled={!!busy || !messages.length}
            onClick={() => {
              if (confirm('清空全部助教对话记录？')) void run('clear')
            }}
          >
            <Trash2 />
            清空记录
          </button>
        </div>
        <div className="dialog-feed" role="log">
          {!messages.length && !busy && (
            <div className="empty-state">
              <Sparkles />
              <strong>正在陪你学习「{page}」</strong>发来一道题，或从下面的问题开始。
            </div>
          )}
          {messages.map((m) => (
            <article key={m.id} className={m.role === 'user' ? 'from-me' : ''}>
              <small>
                {m.role === 'user'
                  ? '我'
                  : 'Orrery · ' + (m.mode === 'demo_engine' ? '演示引擎' : '实时大模型')}
              </small>
              <MarkdownMath markdown={m.content} />
            </article>
          ))}
          {busy === 'send' ? <div className="muted">正在推导…</div> : busy && <Loading />}
          <div ref={bottom} />
        </div>
        <ErrorNotice error={error} />
        <div className="row !gap-2">
          {chips.map((chip) => (
            <button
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
        <div className="chatbox">
          <textarea
            placeholder="输入问题，Shift + Enter 换行"
            aria-label="向助教提问"
            rows={3}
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
          <button className="btn primary" disabled={!!busy || !draft.trim()} onClick={send} aria-label="发送">
            <Send />
          </button>
        </div>
      </div>
    </Modal>
  )
}
