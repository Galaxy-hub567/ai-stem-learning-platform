import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Layers, Plus, RefreshCw, RotateCw, Sparkles, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../api'
import { MarkdownMath } from '../MarkdownMath'
import { ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'

type Subject = 'math' | 'physics' | 'chemistry'

interface FlashcardOut {
  id: number
  subject: Subject
  front_md: string
  back_md: string
  hint_md: string
  source_node_slug: string
  source_session_id: number | null
  ease_factor: number
  interval_days: number
  repetitions: number
  due_at: string
  is_due: boolean
  last_reviewed_at: string | null
}

interface DueResponse {
  due: FlashcardOut[]
  all_cards: FlashcardOut[]
  stats: {
    due_count: number
    total_count: number
    reviewed_today: number
    mastered_count: number
  }
}

const subCn: Record<Subject, string> = { math: '数学', physics: '物理', chemistry: '化学' }

export default function FlashcardsDeck() {
  const { notify } = useWorkspace()
  const [subjectFilter, setSubjectFilter] = useState<'all' | Subject>('all')
  const [flipped, setFlipped] = useState(false)
  const [showHint, setShowHint] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [frontDraft, setFrontDraft] = useState('')
  const [backDraft, setBackDraft] = useState('')
  const [newSub, setNewSub] = useState<Subject>('physics')

  const url = subjectFilter === 'all' ? '/api/flashcards/due' : `/api/flashcards/due?subject=${subjectFilter}`
  const { data, loading, error, reload } = useLoad<DueResponse>(
    async () => (await api.get<DueResponse>(url)).data,
    [url],
  )

  const due = data?.due ?? []
  const allCards = data?.all_cards ?? []
  const stats = data?.stats ?? { due_count: 0, total_count: 0, reviewed_today: 0, mastered_count: 0 }
  const activeCard = due[0] ?? null

  async function syncFromGraph() {
    setSyncing(true)
    try {
      const { data: res } = await api.post<{ added: number; total: number }>('/api/flashcards/sync')
      notify(res.added > 0 ? `已从个人知识星图与 POE-T 证据同步 ${res.added} 张新复习卡` : '星图节点已全部同步，暂无新增卡片')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setSyncing(false)
    }
  }

  async function rateCard(rating: 1 | 2 | 3 | 4) {
    if (!activeCard || reviewing) return
    setReviewing(true)
    try {
      const { data: updated } = await api.post<FlashcardOut>(`/api/flashcards/${activeCard.id}/review`, { rating })
      setFlipped(false)
      setShowHint(false)
      const msg =
        rating === 1
          ? '已标记重来 · 10 分钟后再次巩固'
          : `已按 SM-2 安排：${updated.interval_days} 天后复测（难度因子 ${updated.ease_factor}）`
      notify(msg)
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setReviewing(false)
    }
  }

  async function addManualCard(e: React.FormEvent) {
    e.preventDefault()
    if (!frontDraft.trim() || !backDraft.trim()) return
    try {
      await api.post('/api/flashcards', {
        subject: newSub,
        front_md: frontDraft.trim(),
        back_md: backDraft.trim(),
      })
      setFrontDraft('')
      setBackDraft('')
      setCreating(false)
      notify('已创建自定义复习卡片')
      reload()
    } catch (e2) {
      notify(errorMessage(e2), 'error')
    }
  }

  async function removeCard(id: number) {
    try {
      await api.delete(`/api/flashcards/${id}`)
      notify('已删除卡片')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  return (
    <div className="page max-w-4xl mx-auto space-y-6">
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <span className="muted text-xs">Orrery · 证据驱动间隔重复（SM-2）</span>
          <h1 className="m-0 mt-1 text-2xl font-semibold" style={{ fontFamily: 'var(--font-serif)' }}>
            每日星图复习卡
          </h1>
          <p className="muted text-sm mt-1">
            把个人知识星图命题与 POE-T 迁移证据自动沉淀为主动回忆卡片，每天 5 分钟对抗遗忘曲线。
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            className="btn ghost text-xs"
            disabled={syncing}
            onClick={() => void syncFromGraph()}
          >
            <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
            {syncing ? '同步中…' : '从星图与证据同步卡片'}
          </button>
          <button
            type="button"
            className="btn primary text-xs"
            onClick={() => setCreating((v) => !v)}
          >
            <Plus size={14} />
            新建卡片
          </button>
        </div>
      </header>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          ['今日待复习', stats.due_count, 'var(--primary)'],
          ['今日已巩固', stats.reviewed_today, 'var(--ink)'],
          ['长期已掌握', stats.mastered_count, 'var(--orrery-jade, #2d6a5b)'],
          ['卡片总数', stats.total_count, 'var(--muted)'],
        ].map(([lbl, val, col]) => (
          <div key={String(lbl)} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3">
            <div className="text-xs muted">{lbl}</div>
            <div className="text-2xl font-semibold mt-1 tabular-nums" style={{ color: String(col) }}>
              {val}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {(['all', 'math', 'physics', 'chemistry'] as const).map((sub) => (
          <button
            key={sub}
            type="button"
            onClick={() => {
              setSubjectFilter(sub)
              setFlipped(false)
              setShowHint(false)
            }}
            className={'btn text-xs !py-1.5 ' + (subjectFilter === sub ? 'primary' : 'ghost')}
          >
            {sub === 'all' ? '全部学科' : subCn[sub]}
          </button>
        ))}
      </div>

      {creating && (
        <form
          onSubmit={(e) => void addManualCard(e)}
          className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <strong className="text-sm font-medium">新建主动回忆卡片</strong>
            <div className="flex items-center gap-1.5">
              {(['math', 'physics', 'chemistry'] as Subject[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={'btn text-xs !py-1 !px-2.5 ' + (newSub === s ? 'primary' : 'ghost')}
                  onClick={() => setNewSub(s)}
                >
                  {subCn[s]}
                </button>
              ))}
            </div>
          </div>
          <textarea
            rows={2}
            value={frontDraft}
            onChange={(e) => setFrontDraft(e.target.value)}
            placeholder="正面提问（支持 LaTeX，例如：为什么洛伦兹力永远不做功？）"
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm"
          />
          <textarea
            rows={3}
            value={backDraft}
            onChange={(e) => setBackDraft(e.target.value)}
            placeholder="背面解析 / 推导要点…"
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm"
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn ghost text-xs" onClick={() => setCreating(false)}>
              取消
            </button>
            <button
              type="submit"
              className="btn primary text-xs"
              disabled={!frontDraft.trim() || !backDraft.trim()}
            >
              保存卡片
            </button>
          </div>
        </form>
      )}

      {loading && !data && <Loading />}
      {error && <ErrorNotice error={error} retry={reload} />}

      {data && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-8 shadow-sm">
          {activeCard ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs muted">
                <span className="inline-flex items-center gap-1.5">
                  <Layers size={13} />
                  {subCn[activeCard.subject]} · 已复习 {activeCard.repetitions} 次 · 剩余 {due.length} 张待巩固
                </span>
                {activeCard.source_session_id && (
                  <Link
                    to={`/learn/${activeCard.source_session_id}`}
                    className="text-[var(--primary)] underline underline-offset-2"
                  >
                    回看原课堂证据
                  </Link>
                )}
              </div>

              <div className="py-4 border-y border-[var(--line)] min-h-[140px] flex flex-col justify-center">
                <div className="text-xs uppercase tracking-wider muted mb-2">主动回忆提问</div>
                <div className="text-base leading-relaxed">
                  <MarkdownMath markdown={activeCard.front_md} />
                </div>
                {activeCard.hint_md && !flipped && (
                  <div className="mt-3">
                    {showHint ? (
                      <div className="text-xs muted bg-[var(--surface-2)] rounded-lg px-3 py-2">
                        提示：<MathText text={activeCard.hint_md} />
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="text-xs text-[var(--primary)] bg-transparent border-0 p-0 cursor-pointer underline"
                        onClick={() => setShowHint(true)}
                      >
                        显示线索提示
                      </button>
                    )}
                  </div>
                )}
              </div>

              {!flipped ? (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => setFlipped(true)}
                  >
                    <RotateCw size={15} />
                    我已在脑中回忆，翻面核对解析
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="rounded-xl bg-[var(--surface-2)] p-4">
                    <div className="text-xs muted mb-2">参考解析与证据记录</div>
                    <MarkdownMath markdown={activeCard.back_md} />
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs muted text-center">如实评估刚才的回忆清晰度（SM-2 自动调度下次复习）：</div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {(
                        [
                          [1, '重来', '10 分钟后', 'border-[var(--orrery-terra,#c96a42)] text-[var(--orrery-terra,#c96a42)]'],
                          [2, '困难', '较短间隔', 'border-[var(--orrery-brass,#d49a3a)] text-[var(--amber,#875411)]'],
                          [3, '良好', '标准递增', 'border-[var(--primary)] text-[var(--primary)]'],
                          [4, '轻松', '拉长间隔', 'border-[var(--primary)] bg-[var(--soft)] text-[var(--primary)] font-medium'],
                        ] as const
                      ).map(([rating, title, sub, cls]) => (
                        <button
                          key={rating}
                          type="button"
                          disabled={reviewing}
                          onClick={() => void rateCard(rating)}
                          className={'rounded-xl border px-3 py-2.5 text-center cursor-pointer bg-transparent transition ' + cls}
                        >
                          <div className="text-sm font-medium">{title}</div>
                          <div className="text-[11px] opacity-75">{sub}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="py-10 text-center space-y-3">
              <CheckCircle2 size={32} className="mx-auto text-[var(--primary)]" />
              <h3 className="m-0 text-lg font-medium" style={{ fontFamily: 'var(--font-serif)' }}>
                {stats.total_count > 0 ? '今日待复习卡片已全部完成' : '还没有复习卡片'}
              </h3>
              <p className="muted text-sm max-w-md mx-auto">
                {stats.total_count > 0
                  ? '干得漂亮！所有星图命题均已按遗忘曲线安排下次巩固，你可以回到沉浸讲堂继续攻克新题。'
                  : '在「沉浸讲堂」完成 POE-T 探究点亮个人星图后，点击上方「从星图与证据同步卡片」即可一键生成。'}
              </p>
              <div className="flex justify-center gap-2 pt-2">
                <button type="button" className="btn ghost text-xs" onClick={() => void syncFromGraph()}>
                  <Sparkles size={14} /> 同步星图卡片
                </button>
                <Link to="/learn" className="btn primary text-xs no-underline">
                  回到沉浸讲堂
                </Link>
              </div>
            </div>
          )}
        </section>
      )}

      {allCards.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-sm font-medium muted m-0">全部卡片清单（{allCards.length}）</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            {allCards.slice(0, 20).map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-[11px] muted mb-1">
                    {subCn[c.subject]} · {c.is_due ? '今日待复习' : `${c.interval_days} 天后复测`} · 重复 {c.repetitions} 次
                  </div>
                  <div className="text-sm line-clamp-2 text-[var(--ink)]">
                    <MathText text={c.front_md} />
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn !w-7 !h-7 shrink-0"
                  onClick={() => void removeCard(c.id)}
                  aria-label="删除卡片"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
