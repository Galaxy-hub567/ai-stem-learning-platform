import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { api } from '../api'
import { stripOptionPrefix } from '../option'
import { Empty, ErrorNotice, Loading, MathText, PageTitle, useLoad, useWorkspace } from '../ui'
import type { QuizSummaryOut, RubricStepSchema } from '../types'
import { ExportScores, Field, localDate, subjects, useAction } from './shared'

interface Summary {
  submission_id: number
  student_id: string
  student_name: string
  student_province: string
  total_score: number
  max_score: number
  accuracy_pct: number
  status: string
  submitted_at: string
}
interface Answer {
  answer_id: number
  q_type: string
  knowledge_point: string
  stem: string
  options: string[]
  student_answer: string
  correct_answer: string
  explanation: string
  score: number
  ai_score: number
  teacher_override_score: number | null
  max_score: number
  is_correct: boolean | null
  ai_feedback: string
  rubric: RubricStepSchema[]
}
type Detail = Omit<Summary, 'student_province'> & { quiz_title: string; answers: Answer[] }
interface ScoreUpdate {
  answer_id: number
  teacher_override_score: number
  new_total_score: number
  max_score: number
}

function AnswerReview({
  answer: a,
  index,
  done,
}: {
  answer: Answer
  index: number
  done: (update: ScoreUpdate, comment: string) => void
}) {
  const { busy, error, run } = useAction()
  const [score, setScore] = useState(String(a.score))
  useEffect(() => setScore(String(a.score)), [a.score])
  const [comment, setComment] = useState('')
  const short = a.q_type === 'short'
  const reviewed = a.teacher_override_score != null
  const waiting = a.ai_feedback?.startsWith('等待后台 AI')
  const feedback = reviewed && waiting ? a.ai_feedback.split('\n').slice(1).join('\n') : a.ai_feedback
  async function save() {
    const { data } = await api.put<ScoreUpdate>('/api/answers/' + a.answer_id + '/override', {
      override_score: Number(score),
      teacher_comment: comment.trim() || null,
    })
    done(data, comment.trim())
    setScore(String(data.teacher_override_score))
    setComment('')
  }
  return (
    <article className="card stack">
      <div className="row justify-between">
        <div className="row">
          <strong>第 {index + 1} 题</strong>
          <span className="badge">{short ? '简答题' : '选择题'}</span>
          <span className="muted text-sm">
            <MathText text={a.knowledge_point} />
          </span>
        </div>
        <div className="row">
          {short && (
            <span className={reviewed ? 'badge teal' : 'badge blue'}>{reviewed ? '已复核' : '待复核'}</span>
          )}
          <span
            className="font-semibold tabular-nums"
            style={{
              color: a.is_correct === null ? 'var(--muted)' : a.is_correct ? 'var(--teal)' : 'var(--rose)',
            }}
          >
            {a.score} / {a.max_score} 分
          </span>
        </div>
      </div>
      <div className="stem">
        <MathText text={a.stem} />
      </div>
      {!!a.options.length && (
        <div className="grid sm:grid-cols-2 gap-3">
          {a.options.map((o, i) => (
            <div key={i} className="flex gap-3 min-w-0">
              <span className="muted">{'ABCD'[i]}</span>
              <MathText text={stripOptionPrefix(o, 'ABCD'[i])} />
            </div>
          ))}
        </div>
      )}
      <div className="grid md:grid-cols-2 gap-3">
        <div className="teacher-inset">
          <div className="muted mb-2 text-xs">学生作答</div>
          <MathText text={a.student_answer || '未作答'} />
        </div>
        <div className="teacher-inset">
          <div className="muted mb-2 text-xs">参考答案</div>
          <MathText text={a.correct_answer} />
        </div>
      </div>
      {a.explanation && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">查看解析</summary>
          <div className="mt-3 leading-7">
            <MathText text={a.explanation} />
          </div>
        </details>
      )}
      {short && (
        <>
          {!!a.rubric.length && (
            <div className="teacher-rule">
              <h4 className="font-semibold mb-2">评分标准</h4>
              {a.rubric.map((r, i) => (
                <div className="flex items-start gap-4 py-1.5" key={i}>
                  <span className="muted">{i + 1}.</span>
                  <div className="flex-1 min-w-0">
                    <MathText text={r.step} />
                  </div>
                  <span className="font-medium">{r.points} 分</span>
                </div>
              ))}
            </div>
          )}
          <div className="teacher-rule">
            <div className="row mb-2 justify-between">
              <h4 className="font-semibold">AI 批改与复核记录</h4>
              <span className="muted text-sm">
                {waiting || a.is_correct === null ? 'AI 尚未评分' : 'AI 评分 ' + a.ai_score + ' 分'}
              </span>
            </div>
            <div className="leading-7 whitespace-pre-wrap">
              <MathText text={feedback || '暂无反馈'} />
            </div>
          </div>
          <form
            className="grid gap-3 sm:grid-cols-[130px_1fr_auto] items-end"
            onSubmit={(e) => {
              e.preventDefault()
              void run(save)
            }}
          >
            <Field label={'复核分数（满分 ' + a.max_score + '）'}>
              <input
                className="field"
                type="number"
                required
                min={0}
                max={a.max_score}
                step={0.1}
                value={score}
                onChange={(e) => setScore(e.target.value)}
              />
            </Field>
            <Field label="教师评语">
              <input
                className="field"
                maxLength={1000}
                placeholder="补充点评或调分依据（可选）"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
            <button className="btn primary" disabled={busy}>
              <Check size={16} />
              {busy ? '正在提交…' : reviewed ? '更新复核' : '提交复核'}
            </button>
          </form>
          {error && <ErrorNotice error={error} />}
        </>
      )}
    </article>
  )
}

function Paper({ initial, refresh }: { initial: Detail; refresh: () => void }) {
  const [paper, setPaper] = useState(initial)
  useEffect(() => setPaper(initial), [initial])
  const { notify } = useWorkspace()
  function done(result: ScoreUpdate, comment: string) {
    setPaper((previous) => ({
      ...previous,
      total_score: result.new_total_score,
      status: 'graded',
      accuracy_pct: result.max_score
        ? Math.round((result.new_total_score / result.max_score) * 1000) / 10
        : 0,
      answers: previous.answers.map((a) =>
        a.answer_id === result.answer_id
          ? {
              ...a,
              score: result.teacher_override_score,
              teacher_override_score: result.teacher_override_score,
              is_correct: result.teacher_override_score >= a.max_score * 0.6,
              ai_feedback: [a.ai_feedback, comment ? '【教师复核】' + comment : '']
                .filter(Boolean)
                .join('\n'),
            }
          : a,
      ),
    }))
    notify('已复核，更新后总分为 ' + result.new_total_score + ' / ' + result.max_score + ' 分')
  }
  return (
    <div className="stack">
      <section className="card row justify-between">
        <div>
          <h2 className="section-title">{paper.student_name}</h2>
          <div className="muted text-sm mt-2">
            <MathText text={paper.quiz_title} /> · {localDate(paper.submitted_at, true)}
          </div>
        </div>
        <div className="row">
          <div aria-live="polite" className="tabular-nums">
            <strong className="text-2xl">{paper.total_score}</strong> / {paper.max_score} 分{' '}
            <span className="badge blue">{paper.accuracy_pct}%</span>
          </div>
          <button className="btn" onClick={refresh} title="刷新答卷" aria-label="刷新答卷">
            <RefreshCw size={16} />
          </button>
        </div>
        {paper.status === 'pending_short_grading' && (
          <p className="w-full muted text-sm">简答题尚未完成自动批改，可稍后刷新或直接人工复核。</p>
        )}
      </section>
      {paper.answers.map((a, i) => (
        <AnswerReview key={a.answer_id} answer={a} index={i} done={done} />
      ))}
    </div>
  )
}

function Submission({ id }: { id: number }) {
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<Detail>('/api/submissions/' + id)).data,
    [id],
  )
  return loading && !data ? (
    <Loading />
  ) : error ? (
    <ErrorNotice error={error} retry={reload} />
  ) : (
    data && <Paper initial={data} refresh={reload} />
  )
}

function Attempts({ id, select }: { id: number; select: (id: number) => void }) {
  const { provinces } = useWorkspace()
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<Summary[]>('/api/submissions/quiz/' + id)).data,
    [id],
  )
  return (
    <section className="card">
      <div className="row justify-between">
        <h2 className="section-title">学生答卷{data ? '（' + data.length + '）' : ''}</h2>
        <ExportScores quizId={id} />
      </div>
      {loading && !data ? (
        <Loading />
      ) : error ? (
        <ErrorNotice error={error} retry={reload} />
      ) : !data?.length ? (
        <Empty title="还没有学生提交答卷" description="学生交卷后，即可在这里查看和复核成绩。" />
      ) : (
        <ul className="teacher-list">
          {data.map((s) => (
            <li key={s.submission_id}>
              <button
                className="flex items-center gap-3 w-full text-left group"
                onClick={() => select(s.submission_id)}
              >
                <div className="flex-1 min-w-0">
                  <div className="font-medium group-hover:text-[var(--blue)]">{s.student_name}</div>
                  <div className="muted text-xs mt-1.5">
                    {provinces.find((p) => p.code === s.student_province)?.name ?? s.student_province} ·{' '}
                    {localDate(s.submitted_at, true)}
                  </div>
                </div>
                <div className="text-right text-sm tabular-nums">
                  <div className="font-semibold">
                    {s.total_score} / {s.max_score} 分
                  </div>
                  <div className="mt-1 muted text-xs">
                    {s.status === 'pending_short_grading' ? '简答题待批改' : '得分率 ' + s.accuracy_pct + '%'}
                  </div>
                </div>
                <ChevronRight size={17} className="muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default function Review() {
  const [params, setParams] = useSearchParams()
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<QuizSummaryOut[]>('/api/quizzes', { params: { status: 'published' } })).data,
    [],
  )
  const selected = data?.find((q) => q.id === Number(params.get('quiz'))) ?? data?.[0]
  const answerId = Number(params.get('submission'))
  const [open, setOpen] = useState(false)
  return (
    <div className="stack">
      <PageTitle title="答卷复核" description="核对学生作答与评分步骤，提交复核后成绩将自动更新。">
        {answerId > 0 && selected && (
          <button className="btn" onClick={() => setParams({ quiz: String(selected.id) })}>
            <ArrowLeft size={16} />
            返回答卷列表
          </button>
        )}
      </PageTitle>
      {loading && !data ? (
        <Loading />
      ) : error ? (
        <ErrorNotice error={error} retry={reload} />
      ) : !selected ? (
        <Empty title="还没有已发布的试卷" description="请先在试卷工坊发布一份试卷。" />
      ) : answerId > 0 ? (
        <Submission key={answerId} id={answerId} />
      ) : (
        <>
          <section className="card">
            <button
              className="flex w-full items-center gap-3 text-left"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <span className="muted text-sm shrink-0">选择试卷</span>
              <span className="flex-1 min-w-0 font-semibold">
                <MathText text={selected.title} />
              </span>
              <ChevronDown size={18} className={open ? 'rotate-180' : ''} />
            </button>
            {open && (
              <div className="teacher-rule mt-4 max-h-72 overflow-y-auto">
                {data?.map((q) => (
                  <button
                    key={q.id}
                    className="flex items-center text-left w-full hover:bg-stone-50 px-2 py-3 rounded-md gap-3"
                    onClick={() => {
                      setParams({ quiz: String(q.id) })
                      setOpen(false)
                    }}
                  >
                    <span className="badge">{subjects[q.subject]}</span>
                    <span className="flex-1">
                      <MathText text={q.title} />
                    </span>
                    {q.id === selected.id && <Check size={16} color="var(--blue)" />}
                  </button>
                ))}
              </div>
            )}
          </section>
          <Attempts
            key={selected.id}
            id={selected.id}
            select={(id) => setParams({ quiz: String(selected.id), submission: String(id) })}
          />
        </>
      )}
    </div>
  )
}
