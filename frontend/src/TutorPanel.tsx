import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Bot, MessageCircleQuestion, Send, Settings2, Sparkles, Trash2 } from 'lucide-react'
import { api, errorMessage } from './api'
import type { TutorAskRequest, TutorMessageOut } from './types'
import { ErrorNotice, Loading, MathText, Modal, useLoad, useWorkspace } from './ui'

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
      <button
        type="button"
        className={compact ? 'btn ghost text-brand' : 'btn'}
        onClick={() => setOpen(true)}
      >
        <MessageCircleQuestion size={16} />
        AI 导师追问
      </button>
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
    async () => (await api.get<TutorMessageOut[]>('/api/tutor/history/' + questionId)).data,
    [questionId],
  )
  const [messages, setMessages] = useState<TutorMessageOut[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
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
    setConfirmClear(false)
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
  const needsApiKey = /api[\s_-]?key|模型设置|未配置|密钥|401|鉴权/i.test(sendError)
  const trimmedWrong = (wrongAnswer?.trim() || '').slice(0, 2000)
  const displayWrong = trimmedWrong.length > 48 ? trimmedWrong.slice(0, 48) + '…' : trimmedWrong

  async function ask(raw: string) {
    const text = raw.trim()
    if (!text || busy) return
    mutatedRef.current = true
    setSending(true)
    setSendError('')
    setConfirmClear(false)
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
    mutatedRef.current = true
    setClearing(true)
    setSendError('')
    try {
      await api.delete('/api/tutor/history/' + questionId)
      if (!aliveRef.current) return
      setMessages([])
      setConfirmClear(false)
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
    <Modal drawer title="AI 导师单题追问" onClose={onClose}>
      <div className="flex h-[calc(100dvh-116px)] max-sm:h-[calc(100dvh-96px)] flex-col gap-3.5">
        <div className="shrink-0 rounded-xl border border-line bg-paper p-3.5 text-sm">
          <div className="row mb-2 justify-between gap-2">
            <span className="font-semibold text-ink">当前题目</span>
            <div className="row gap-1.5">
              {knowledgePoint && (
                <span className="badge blue">
                  <MathText text={knowledgePoint} />
                </span>
              )}
              {displayWrong && (
                <span className="badge rose max-w-[230px] truncate" title={trimmedWrong}>
                  你的作答：<MathText text={displayWrong} />
                </span>
              )}
            </div>
          </div>
          <div className="max-h-24 overflow-y-auto text-[13px] leading-6 text-ink">
            <MathText text={stem} />
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={busy}
              onClick={() => void ask(chip)}
              className="rounded-full border border-line bg-white px-3 py-1.5 text-xs text-ink hover:border-brand hover:bg-blue-50 hover:text-brand"
            >
              {chip}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-xl border border-line bg-white p-3.5">
          {history.loading && !messages.length ? (
            <Loading />
          ) : history.error && !messages.length ? (
            <ErrorNotice error={history.error} retry={history.reload} />
          ) : !messages.length ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-blue-50 text-brand">
                <Bot size={22} />
              </span>
              <strong className="text-sm text-ink">随时追问本题思路、公式推导或易错点</strong>
              <p className="muted max-w-xs text-xs leading-5">
                AI 导师已读取本题题干、标准答案、解析与你的目标考区考情，点击上方快捷问题或直接输入提问。
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isUser = m.role === 'user'
              return (
                <div key={m.id} className={isUser ? 'flex justify-end' : 'flex justify-start'}>
                  <div
                    className={
                      'max-w-[92%] rounded-xl px-3.5 py-2.5 text-[14px] leading-7 ' +
                      (isUser ? 'bg-[#eaf4ff] text-ink' : 'border border-line bg-paper text-ink')
                    }
                  >
                    {!isUser && (
                      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-brand">
                        <Sparkles size={13} />
                        AI 数理化导师
                      </div>
                    )}
                    <MathText text={m.content} />
                  </div>
                </div>
              )
            })
          )}
          {sending && (
            <div className="flex justify-start">
              <div className="rounded-xl border border-line bg-paper px-3.5 py-2.5 text-xs muted">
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
              <button
                type="button"
                className="btn primary w-full"
                onClick={() => {
                  onClose()
                  settings('model')
                }}
              >
                <Settings2 size={15} />
                前往模型设置接入 API Key
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="shrink-0 space-y-2.5 border-t border-line pt-3">
          <textarea
            className="field w-full"
            aria-label="向 AI 导师提问"
            rows={2}
            maxLength={2000}
            disabled={busy}
            placeholder="输入你的疑问（例如：为什么这里要分类讨论 a=0？）"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                void ask(input)
              }
            }}
          />
          <div className="row justify-between">
            {messages.length > 0 ? (
              confirmClear ? (
                <div className="row gap-1.5">
                  <button
                    type="button"
                    className="btn danger"
                    disabled={busy}
                    onClick={() => void clearHistory()}
                  >
                    确认清空
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busy}
                    onClick={() => setConfirmClear(false)}
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn ghost text-xs"
                  disabled={busy}
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 size={14} />
                  清空记录
                </button>
              )
            ) : (
              <span className="muted text-xs">Ctrl + Enter 快速发送</span>
            )}
            <button className="btn primary" disabled={busy || !input.trim()}>
              <Send size={15} />
              {sending ? '思考中…' : '发送追问'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  )
}
