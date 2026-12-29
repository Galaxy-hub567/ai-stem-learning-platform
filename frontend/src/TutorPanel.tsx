import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  MessageCircleQuestion,
  Send,
  Settings2,
  MessageCircle,
  Trash2,
} from 'lucide-react'
import { api, errorMessage } from './api'
import { SpatialDrawer, TactileButton, confirmAction } from './design'
import { MarkdownMath } from './MarkdownMath'
import type { TutorAskRequest, TutorMessageOut } from './types'
import { ErrorNotice, Loading, MathText, useLoad, useWorkspace } from './ui'

const QUICK_PROMPTS = [
  '第一步为什么这样列式？',
  '有没有更简洁的通法或二级结论？',
  '这道题最容易掉进什么坑？',
  '给我举一个同类型的变形例题',
]

export function TutorTrigger({
  questionId,
  stem,
  knowledgePoint,
  wrongAnswer,
  compact = false,
}: {
  questionId: number
  stem: string
  knowledgePoint?: string
  wrongAnswer?: string
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <TactileButton
        type="button"
        variant={compact ? 'ghost' : 'outline'}
        size="sm"
        className={compact ? '!text-[var(--indigo)]' : undefined}
        iconLeft={<MessageCircleQuestion size={15} />}
        onClick={() => setOpen(true)}
      >
        AI 导师追问
      </TactileButton>
      {open && (
        <TutorPanel
          key={questionId}
          questionId={questionId}
          stem={stem}
          knowledgePoint={knowledgePoint}
          wrongAnswer={wrongAnswer}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

export function TutorPanel({
  questionId,
  stem,
  knowledgePoint,
  wrongAnswer,
  onClose,
}: {
  questionId: number
  stem: string
  knowledgePoint?: string
  wrongAnswer?: string
  onClose: () => void
}) {
  const { settings, notify } = useWorkspace()
  const history = useLoad(
    async () =>
      (await api.get<TutorMessageOut[]>('/api/tutor/history/' + questionId)).data,
    [questionId],
  )
  const [messages, setMessages] = useState<TutorMessageOut[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [sendError, setSendError] = useState('')
  const aliveRef = useRef(true)
  const mutatedRef = useRef(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  useEffect(() => {
    mutatedRef.current = false
    setMessages([])
    setInput('')
    setSendError('')
  }, [questionId])

  useEffect(() => {
    if (history.data && !mutatedRef.current) {
      setMessages(history.data)
    }
  }, [history.data])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, sending])

  const busy = sending || clearing || history.loading
  const needsApiKey = /api[\s_-]?key|模型设置|未配置|密钥|401|鉴权/i.test(
    sendError,
  )
  const trimmedWrong = (wrongAnswer?.trim() || '').slice(0, 2000)
  const displayWrong = trimmedWrong

  async function ask(raw: string) {
    const text = raw.trim()
    if (!text || busy) return
    mutatedRef.current = true
    setSending(true)
    setSendError('')
    const optimisticId = -Date.now()
    const optimistic: TutorMessageOut = {
      id: optimisticId,
      question_id: questionId,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, optimistic])
    setInput('')
    try {
      const body: TutorAskRequest = {
        question_id: questionId,
        message: text,
        student_wrong_answer: trimmedWrong,
      }
      const { data } = await api.post<TutorMessageOut>('/api/tutor/ask', body)
      if (!aliveRef.current) return
      setMessages((prev) => [...prev, data])
    } catch (e) {
      if (!aliveRef.current) return
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId))
      setInput(text)
      setSendError(errorMessage(e))
    } finally {
      if (aliveRef.current) setSending(false)
    }
  }

  async function clearHistory() {
    if (busy) return
    const ok = await confirmAction({
      title: '清空本题追问记录？',
      description: '清空后可随时围绕本题重新发起追问，原题目与解析不受影响。',
      confirmLabel: '确认清空',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!ok) return
    mutatedRef.current = true
    setClearing(true)
    setSendError('')
    try {
      await api.delete('/api/tutor/history/' + questionId)
      if (!aliveRef.current) return
      setMessages([])
      notify('已清空本题追问记录')
    } catch (e) {
      if (aliveRef.current) setSendError(errorMessage(e))
    } finally {
      if (aliveRef.current) setClearing(false)
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    void ask(input)
  }

  return (
    <SpatialDrawer
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      direction="right"
      title="AI 导师单题追问"
      description="结合本题题干与解析逐步剖析"
      className="orrery-drawer-content--legacy"
      bodyClassName="!flex !flex-col !overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3.5">
        {/* Question Context Card */}
        <div className="shrink-0 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3.5 text-sm">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
            <span className="text-caption font-semibold text-[var(--ink-2)]">
              当前题目
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {knowledgePoint && (
                <span className="badge blue">
                  <MathText text={knowledgePoint} />
                </span>
              )}
              {displayWrong && (
                <span
                  className="badge rose max-w-[230px] truncate"
                  title={trimmedWrong}
                >
                  你的作答：<MathText text={displayWrong} />
                </span>
              )}
            </div>
          </div>
          <div
            className="max-h-24 overflow-y-auto text-[13px] leading-6 text-[var(--ink)] pr-1"
            data-scroll-area="true"
          >
            <MathText text={stem} />
          </div>
        </div>

        {/* Quick Prompts */}
        <div className="flex shrink-0 flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={busy}
              onClick={() => void ask(chip)}
              className="chip"
            >
              {chip}
            </button>
          ))}
        </div>

        {/* Conversation Feed */}
        <div
          className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3.5"
          role="log"
          data-scroll-area="true"
        >
          {history.loading && !messages.length ? (
            <Loading />
          ) : history.error && !messages.length ? (
            <ErrorNotice error={history.error} retry={history.reload} />
          ) : !messages.length ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
              <span
                className="grid h-11 w-11 place-items-center rounded-full border border-[var(--line)]"
                style={{
                  background: 'var(--indigo-soft)',
                  color: 'var(--indigo)',
                }}
              >
                <MessageCircleQuestion size={20} />
              </span>
              <strong
                className="text-sm text-[var(--ink)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                随时追问本题思路、公式推导或易错点
              </strong>
              <p className="max-w-xs text-caption leading-5 text-[var(--muted)]">
                AI 导师已读取本题题干、标准答案、解析与目标考区考情，点击上方快捷问题或直接输入提问。
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isUser = m.role === 'user'
              return (
                <div
                  key={m.id}
                  className={isUser ? 'flex justify-end' : 'flex justify-start'}
                >
                  <div
                    className="max-w-[92%] rounded-xl px-3.5 py-2.5 text-[14px] leading-7 text-[var(--ink)]"
                    style={
                      isUser
                        ? {
                            background: 'var(--indigo-soft)',
                            border:
                              '1px solid color-mix(in srgb, var(--indigo) 22%, transparent)',
                          }
                        : {
                            background: 'var(--surface)',
                            border: '1px solid var(--line)',
                          }
                    }
                  >
                    {!isUser && (
                      <div className="mb-1 flex items-center gap-1.5 text-caption font-medium text-[var(--indigo)]">
                        <MessageCircle size={13} />
                        AI 数理化导师
                      </div>
                    )}
                    <MarkdownMath markdown={m.content} />
                  </div>
                </div>
              )
            })
          )}
          {sending && (
            <div className="flex justify-start">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 text-caption text-[var(--muted)]">
                AI 导师正在组织推导步骤…
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {sendError && (
          <div className="shrink-0 space-y-2">
            <ErrorNotice error={sendError} />
            {needsApiKey && (
              <TactileButton
                type="button"
                variant="primary"
                size="sm"
                className="w-full"
                iconLeft={<Settings2 size={14} />}
                onClick={() => {
                  onClose()
                  settings('model')
                }}
              >
                前往模型与连接设置
              </TactileButton>
            )}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="shrink-0 space-y-2.5 border-t border-[var(--line)] pt-3"
        >
          <textarea
            className="field w-full"
            aria-label="向 AI 导师提问"
            rows={2}
            maxLength={2000}
            disabled={busy}
            placeholder="输入你的疑问（例如：为什么这里要分类讨论 a = 0？）"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                void ask(input)
              }
            }}
          />
          <div className="flex items-center justify-between gap-2">
            {messages.length > 0 ? (
              <TactileButton
                type="button"
                variant="ghost"
                size="xs"
                disabled={busy}
                loading={clearing}
                iconLeft={<Trash2 size={13} />}
                onClick={() => void clearHistory()}
              >
                清空记录
              </TactileButton>
            ) : (
              <span className="text-caption text-[var(--muted)]">
                Ctrl + Enter 快速发送
              </span>
            )}
            <TactileButton
              type="submit"
              variant="primary"
              size="sm"
              loading={sending}
              disabled={busy || !input.trim()}
              iconLeft={<Send size={14} />}
            >
              {sending ? '思考中…' : '发送追问'}
            </TactileButton>
          </div>
        </form>
      </div>
    </SpatialDrawer>
  )
}
