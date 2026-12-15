import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  PencilRuler,
  Sparkles,
  ArrowRight,
  Atom,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Flag,
  FlaskConical,
  History,
  Timer,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import Scratchpad from './Scratchpad'
import { askCopilot } from '../CopilotDrawer'
import { TutorTrigger } from '../TutorPanel'
import {
  Empty,
  ErrorNotice,
  Loading,
  MathText,
  Modal,
  PageTitle,
  ProvinceOptions,
  TaskProgress,
  useLoad,
  useWorkspace,
} from '../ui'
import type { QuizSummaryOut, QuizSubmitRequest } from '../types'
import {
  ChoiceList,
  dateLabel,
  Explanation,
  levels,
  ShortAnswer,
  SubjectFilter,
  subjects,
  useInitialSubject,
  Verdict,
} from './Practice'
import type { Question } from './Practice'

export type StudentQuiz = QuizSummaryOut & { questions: Question[] }
type Submission = {
  submission_id: number
  quiz_title: string
  total_score: number
  max_score: number
  accuracy_pct: number
  submitted_at: string
  status: string
  mode: string
  subject: string
}
type Result = Submission & {
  grading_task_id?: string | null
  answers: (Pick<Question, 'stem' | 'q_type' | 'options' | 'max_score' | 'knowledge_point'> & {
    answer_id: number
    question_id: number
    is_correct: boolean | null
    score: number
    student_answer: string
    correct_answer: string
    explanation: string
    ai_feedback: string
    teacher_override_score: number | null
  })[]
}

export default function Exams() {
  const { quizId, submissionId } = useParams()
  const qid = quizId ? Number(quizId) : NaN
  const sid = submissionId ? Number(submissionId) : NaN
  if (Number.isInteger(qid) && qid > 0) return <TakeExam key={qid} quizId={qid} />
  if (Number.isInteger(sid) && sid > 0) return <Review key={sid} id={sid} />
  return <Library />
}

function Library() {
  const { provinces, navigate } = useWorkspace()
  const [params] = useSearchParams()
  const [subject, setSubject] = useState(useInitialSubject())
  const [province, setProvince] = useState(() => {
    const p = params.get('province') || ''
    return p === 'ALL' ? '' : p
  })
  const [grade, setGrade] = useState('')
  const quizzes = useLoad(
    async () =>
      (
        await api.get<QuizSummaryOut[]>('/api/quizzes', {
          params: { subject: subject || undefined, province_code: province || undefined },
        })
      ).data,
    [subject, province],
  )
  const visibleQuizzes = (quizzes.data ?? []).filter((q) => {
    if (!grade || !q.grade_hint || q.grade_hint === '高一至高三' || q.grade_hint.includes('全')) return true
    return q.grade_hint.includes(grade)
  })
  const history = useLoad(async () => (await api.get<Submission[]>('/api/submissions/my')).data, [])
  return (
    <div className="stack">
      <PageTitle
        title="真题与专题测验"
        description="按学科、目标考区与年级筛选全套数理化专题试卷，交卷后自动评分、沉淀错题并支持单题 AI 导师追问。"
      />
      <section className="card">
        <div className="row justify-between pb-3">
          <div className="row">
            <h2 className="section-title">试卷库</h2>
            {quizzes.data && <span className="muted text-xs">共 {visibleQuizzes.length} 套</span>}
          </div>
          <div className="row">
            <SubjectFilter value={subject} onChange={setSubject} />
            <select
              aria-label="年级"
              className="field practice-filter"
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
            >
              <option value="">全部年级</option>
              <option value="高一">高一</option>
              <option value="高二">高二</option>
              <option value="高三">高三</option>
            </select>
            <select
              aria-label="考区"
              className="field practice-filter"
              value={province}
              onChange={(e) => setProvince(e.target.value)}
            >
              <ProvinceOptions provinces={provinces} allValue="" allLabel="全部考区" />
            </select>
          </div>
        </div>
        {quizzes.error ? (
          <ErrorNotice error={quizzes.error} retry={quizzes.reload} />
        ) : quizzes.loading && !quizzes.data ? (
          <Loading />
        ) : !visibleQuizzes.length ? (
          <Empty title="暂无匹配的试卷" description="换个学科、年级或选择全部考区再试试。" />
        ) : (
          visibleQuizzes.map((q) => {
            const Icon = q.subject === 'math' ? Calculator : q.subject === 'physics' ? Atom : FlaskConical
            return (
              <article key={q.id} className="practice-list-row">
                <span className={'practice-subject ' + q.subject}>
                  <Icon size={21} />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="mb-2 text-[15px] font-semibold">
                    <MathText text={q.title} />
                  </h3>
                  <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
                    <span className="badge blue">{subjects[q.subject]}</span>
                    {q.grade_hint && <span className="badge">{q.grade_hint}</span>}
                    {q.source_origin && <span className="badge teal">{q.source_origin}</span>}
                    <span className="muted">
                      {provinces.find((p) => p.code === q.province_code)?.name || q.province_code}
                    </span>
                    <span className="muted">共 {q.question_count} 题</span>
                  </div>
                </div>
                <button
                  className="btn"
                  disabled={!q.question_count}
                  onClick={() => navigate('/exams/take/' + q.id)}
                >
                  开始作答 <ArrowRight size={15} />
                </button>
              </article>
            )
          })
        )}
      </section>
      <section className="card">
        <h2 className="section-title mb-4 flex items-center gap-2">
          <History size={18} />
          我的历史测验记录
        </h2>
        {history.error ? (
          <ErrorNotice error={history.error} retry={history.reload} />
        ) : history.loading && !history.data ? (
          <Loading />
        ) : !history.data?.length ? (
          <Empty title="还没有测验记录" description="完成第一份试卷后，可在这里回顾每道题的解析。" />
        ) : (
          history.data.map((row) => (
            <button
              key={row.submission_id}
              className="practice-list-row group w-full text-left"
              onClick={() => navigate('/exams/review/' + row.submission_id)}
            >
              <span className="min-w-0 flex-1">
                <MathText className="font-medium group-hover:text-[var(--blue)]" text={row.quiz_title} />
                <span className="muted mt-1 block text-xs">
                  {dateLabel(row.submitted_at)} ·{' '}
                  {row.mode === 'remediation' ? '错题巩固' : subjects[row.subject]}
                </span>
              </span>
              {row.status === 'pending_short_grading' ? (
                <span className="badge">待批改</span>
              ) : (
                <span className="text-right tabular-nums">
                  <strong>
                    {row.total_score} / {row.max_score}
                  </strong>
                  <span className="muted mt-1 block text-xs">得分率 {row.accuracy_pct}%</span>
                </span>
              )}
              <ChevronRight size={16} className="muted" />
            </button>
          ))
        )}
      </section>
    </div>
  )
}

function TakeExam({ quizId }: { quizId: number }) {
  const { navigate } = useWorkspace()
  const quiz = useLoad(async () => (await api.get<StudentQuiz>('/api/quizzes/' + quizId)).data, [quizId])
  if (quiz.loading && !quiz.data) return <Loading />
  if (!quiz.data?.questions.length)
    return (
      <div className="stack mx-auto max-w-3xl p-6">
        <button className="btn self-start" onClick={() => navigate('/exams')}>
          <ArrowLeft size={15} /> 返回测验
        </button>
        {quiz.error ? (
          <ErrorNotice error={quiz.error} retry={quiz.reload} />
        ) : (
          <Empty title="这份试卷暂无题目" />
        )}
      </div>
    )
  return <ExamWorkspace quiz={quiz.data} />
}

type Draft = {
  answers: Record<number, string>
  flagged: number[]
  index: number
  started: number
  minutes: number
}

function readDraft(key: string, total: number): Draft {
  try {
    const saved = sessionStorage.getItem(key)
    if (saved) {
      const draft: Draft = JSON.parse(saved)
      if (draft.answers && Array.isArray(draft.flagged)) {
        const index = Number.isInteger(draft.index) ? draft.index : 0
        return { ...draft, index: Math.max(0, Math.min(index, total - 1)) }
      }
    }
  } catch {
    /* Session storage is optional in privacy mode. */
  }
  return { answers: {}, flagged: [], index: 0, started: Date.now(), minutes: 0 }
}

function ExamWorkspace({ quiz }: { quiz: StudentQuiz }) {
  const { user } = useWorkspace()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const mode = params.get('mode') === 'remediation' ? 'remediation' : 'exam'
  const key = [
    'exam',
    user.id,
    quiz.id,
    quiz.updated_at,
    mode,
    quiz.questions.map((q) => q.id).join('-'),
  ].join(':')
  const questions = quiz.questions
  const total = questions.length
  const [scratch, toggleScratch] = useState(false)
  const [draft, setDraft] = useState(() => readDraft(key, total))
  const { answers, flagged, index, started, minutes } = draft
  const [confirm, setConfirm] = useState<'submit' | 'leave' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [canSave, setCanSave] = useState(true)
  const [elapsed, setElapsed] = useState(() => Math.floor((Date.now() - started) / 1000))
  useEffect(() => {
    const id = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(id)
  }, [started])
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(draft))
    } catch {
      setCanSave(false)
    }
  }, [key, draft])
  const q = questions[index]
  const answered = questions.filter((item) => answers[item.id]?.trim()).length
  const marked = flagged.includes(q.id)
  const expired = minutes > 0 && elapsed >= minutes * 60
  const seconds = minutes && !expired ? minutes * 60 - elapsed : elapsed
  const duration = [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':')
  const setAnswer = useCallback(
    (value: string) => {
      setDraft((d) => ({ ...d, answers: { ...d.answers, [q.id]: value } }))
    },
    [q.id],
  )
  const toggleFlag = useCallback(() => {
    setDraft((d) => ({
      ...d,
      flagged: d.flagged.includes(q.id) ? d.flagged.filter((id) => id !== q.id) : [...d.flagged, q.id],
    }))
  }, [q.id])
  const jump = useCallback(
    (to: number) => {
      if (to < 0 || to >= total) return
      setDraft((d) => ({ ...d, index: to }))
      window.scrollTo(0, 0)
    },
    [total],
  )
  useEffect(() => {
    if (confirm || busy) return
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey)
        return
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, select, dialog'))
      )
        return
      const key = event.key
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        jump(index + (key === 'ArrowLeft' ? -1 : 1))
      } else if (key.toUpperCase() === 'F') {
        if (!event.repeat) toggleFlag()
      } else if (q.q_type === 'mcq' && /^[1-4A-D]$/i.test(key)) {
        const option = '1234'.includes(key) ? Number(key) - 1 : 'ABCD'.indexOf(key.toUpperCase())
        if (option < q.options.length) setAnswer('ABCD'[option])
      } else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, confirm, index, jump, q, setAnswer, toggleFlag])
  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    const body: QuizSubmitRequest = {
      mode,
      answers: questions.map((item) => ({
        question_id: item.id,
        student_answer: answers[item.id]?.trim() || '',
      })),
    }
    try {
      const { data } = await api.post<Result>('/api/quizzes/' + quiz.id + '/submit', body)
      try {
        sessionStorage.removeItem(key)
        if (data.grading_task_id)
          sessionStorage.setItem('grading:' + user.id + ':' + data.submission_id, data.grading_task_id)
      } catch {
        /* The task is also attached to this navigation. */
      }
      navigate('/exams/review/' + data.submission_id, {
        replace: true,
        state: { task: data.grading_task_id, user: user.id },
      })
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <div className="exam-workspace">
      <header className="exam-toolbar">
        <div>
          <button className="btn ghost" aria-label="退出测验" onClick={() => setConfirm('leave')}>
            <ArrowLeft size={18} />
          </button>
          <h1 className="min-w-0 flex-1 text-base font-semibold">
            <MathText text={quiz.title} />
          </h1>
          <div className="exam-actions">
            <button className="btn" aria-pressed={scratch} onClick={() => toggleScratch(!scratch)}>
              <PencilRuler />
              {scratch ? '收起草稿板' : '演算草稿板'}
            </button>
            <button className="link" onClick={() => askCopilot()}>
              <Sparkles size={15} />
              AI 助教
            </button>
            <label className="flex items-center gap-1.5 tabular-nums">
              <Timer size={17} className="muted" />
              <select
                value={minutes}
                aria-label="计时模式"
                className="cursor-pointer bg-transparent text-xs"
                onChange={(e) => setDraft({ ...draft, minutes: Number(e.target.value) })}
              >
                <option value={0}>已用时</option>
                {[15, 30, 45, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n} 分钟倒计时
                  </option>
                ))}
              </select>
              <strong>{duration}</strong>
            </label>
            <span className="muted text-[13px]">
              已答 {answered}/{total}
            </span>
            <button
              className="btn primary"
              onClick={() => {
                setConfirm('submit')
                setError('')
              }}
            >
              交卷评分
            </button>
          </div>
        </div>
        <div
          role="progressbar"
          aria-label="答题进度"
          aria-valuenow={answered}
          aria-valuemin={0}
          aria-valuemax={total}
          className="exam-progress"
        >
          <span style={{ width: (100 * answered) / total + '%' }} />
        </div>
      </header>
      <Scratchpad open={scratch} close={() => toggleScratch(false)} />
      <div className="exam-layout">
        <aside className="card exam-sheet">
          <div className="flex items-center justify-between">
            <h2 className="section-title">答题卡</h2>
            <span className="muted text-xs">共 {total} 题</span>
          </div>
          <div className="exam-grid">
            {questions.map((item, i) => {
              const done = Boolean(answers[item.id]?.trim()),
                flag = flagged.includes(item.id)
              return (
                <button
                  key={item.id}
                  className={(done ? 'done ' : '') + (flag ? 'flagged ' : '')}
                  aria-current={index === i ? 'step' : undefined}
                  aria-label={'第 ' + (i + 1) + ' 题，' + (done ? '已答' : '未答') + (flag ? '，存疑' : '')}
                  onClick={() => jump(i)}
                >
                  {i + 1}
                  {flag && <Flag size={10} fill="currentColor" />}
                </button>
              )
            })}
          </div>
          <div className="exam-legend">
            <span>未答</span>
            <span>已答</span>
            <span>
              <Flag size={12} />
              存疑
            </span>
          </div>
        </aside>
        <div className="min-w-0 max-w-3xl">
          {expired && (
            <div
              className="mb-4 flex items-center gap-2 rounded-lg bg-amber-50 p-4 text-amber-900"
              role="status"
            >
              <Clock3 size={17} /> 倒计时结束，已切换为累计用时。请检查答案后交卷。
            </div>
          )}
          <section className="card exam-question">
            <div className="row justify-between">
              <div className="row">
                <strong className="text-base">第 {index + 1} 题</strong>
                <span className="badge blue">{q.q_type === 'mcq' ? '单选题' : '简答题'}</span>
                <span className="muted text-[13px]">
                  {levels[q.difficulty]} · {q.max_score} 分
                </span>
              </div>
              <button className="btn ghost" aria-pressed={marked} onClick={toggleFlag}>
                <Flag size={16} className={marked ? 'fill-amber-600 text-amber-600' : ''} />
                {marked ? '取消存疑' : '标记存疑'}
              </button>
            </div>
            <MathText text={q.stem} className="stem my-6 block" />
            {q.q_type === 'mcq' ? (
              <ChoiceList options={q.options} value={answers[q.id]} onChange={setAnswer} />
            ) : (
              <ShortAnswer key={q.id} value={answers[q.id] || ''} onChange={setAnswer} />
            )}
            <div className="mt-7 flex justify-between gap-3 border-t pt-5">
              <button className="btn" disabled={!index} onClick={() => jump(index - 1)}>
                <ChevronLeft size={16} />
                上一题
              </button>
              {index + 1 < total ? (
                <button className="btn primary" onClick={() => jump(index + 1)}>
                  下一题
                  <ChevronRight size={16} />
                </button>
              ) : (
                <button
                  className="btn primary"
                  onClick={() => {
                    setError('')
                    setConfirm('submit')
                  }}
                >
                  交卷评分
                </button>
              )}
            </div>
          </section>
          <p className="muted mt-4 text-center text-xs leading-5">
            ← / → 切换题目{q.q_type === 'mcq' && ' · 1–4 或 A–D 选择答案'} · F 标记或取消存疑
          </p>
          <p className="muted mt-1 text-center text-xs">
            {canSave ? '答案已暂存在当前浏览器标签页' : '浏览器未启用暂存，离开页面后答案可能丢失'}
          </p>
        </div>
      </div>
      {confirm && (
        <Modal
          title={confirm === 'submit' ? '确认交卷评分？' : '退出测验？'}
          onClose={() => !busy && setConfirm(null)}
        >
          <div className="stack">
            {confirm === 'submit' ? (
              <>
                <p>
                  已答 {answered} 题，未答 {total - answered} 题，标记存疑 {flagged.length}{' '}
                  题。交卷后无法再修改答案。
                </p>
                {answered < total && <p className="text-[var(--rose)]">未作答的题目将按空白答案提交。</p>}
                {error && <ErrorNotice error={error} />}
              </>
            ) : (
              <p>
                {canSave
                  ? '答案会保留在当前标签页，重新打开这份试卷可继续作答。'
                  : '暂存不可用，退出后会丢失答案。'}
              </p>
            )}
            <div className="row justify-end">
              <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
                继续作答
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={confirm === 'submit' ? submit : () => navigate('/exams')}
              >
                {confirm === 'leave' ? '退出测验' : busy ? '正在交卷…' : '确认交卷'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Review({ id }: { id: number }) {
  const { user, navigate } = useWorkspace()
  const { state } = useLocation()
  const [task] = useState<string | undefined>(() => {
    if (state?.user === user.id && state.task) return state.task
    try {
      return sessionStorage.getItem('grading:' + user.id + ':' + id) || undefined
    } catch {
      return undefined
    }
  })
  const { data, error, loading, reload } = useLoad(
    async () => (await api.get<Result>('/api/submissions/' + id)).data,
    [id],
  )
  const pending = data?.status === 'pending_short_grading'
  const [failed, setFailed] = useState(false)
  const [pollError, setPollError] = useState('')
  useEffect(() => {
    // Submissions reopened in a new tab do not include the original grading task ID.
    if (!pending || task || error || loading) return
    let active = true
    let timer = window.setTimeout(check, 10000)
    async function check() {
      try {
        const result = await api.get<Result>('/api/submissions/' + id)
        if (!active) return
        setPollError('')
        if (result.data.status !== 'pending_short_grading') reload()
        else timer = window.setTimeout(check, 10000)
      } catch (e) {
        if (active) setPollError(errorMessage(e))
      }
    }
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, pending, task, error, loading, reload])
  return (
    <div className="stack">
      <PageTitle title="测验结果">
        <button className="btn" onClick={() => navigate('/exams')}>
          <ArrowLeft size={15} />
          返回测验
        </button>
      </PageTitle>
      {error && <ErrorNotice error={error} retry={reload} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          <section className="card row justify-between">
            <div className="min-w-0">
              <h2 className="section-title">
                <MathText text={data.quiz_title} />
              </h2>
              <p className="muted mt-2 text-[13px]">
                {dateLabel(data.submitted_at)} · 共 {data.answers.length} 题
              </p>
            </div>
            <div className="flex gap-8 tabular-nums">
              <div>
                <p className="muted mb-1 text-xs">{pending ? '当前得分' : '总得分'}</p>
                <strong className="text-2xl">{data.total_score}</strong>
                <span className="muted"> / {data.max_score}</span>
              </div>
              <div>
                <p className="muted mb-1 text-xs">{pending ? '当前得分率' : '得分率'}</p>
                <strong className="text-2xl text-[var(--teal)]">{data.accuracy_pct}%</strong>
              </div>
            </div>
          </section>
          {pending && task && <TaskProgress id={task} onSuccess={reload} onFailure={() => setFailed(true)} />}
          {pending && pollError && <ErrorNotice error={pollError} />}
          {pending && (!task || failed) && (
            <div className="card row justify-between">
              <p>{failed ? '简答题未能完成自动评分，可联系教师复核。' : '简答题待批改，结果会自动刷新。'}</p>
              <button
                className="btn"
                onClick={() => {
                  setPollError('')
                  reload()
                }}
              >
                刷新成绩
              </button>
            </div>
          )}
          {data.answers.map((a, i) => (
            <article className="card stack" key={a.answer_id}>
              <div className="row justify-between">
                <div className="row">
                  <strong>第 {i + 1} 题</strong>
                  <span className="badge">
                    <MathText text={a.knowledge_point} />
                  </span>
                  <Verdict correct={a.is_correct} />
                </div>
                <strong>
                  {a.is_correct == null ? '—' : a.score} / {a.max_score} 分
                </strong>
              </div>
              <MathText className="stem" text={a.stem} />
              {a.q_type === 'mcq' && (
                <ChoiceList options={a.options} value={a.student_answer} correct={a.correct_answer} />
              )}
              <Explanation
                answer={a.correct_answer}
                response={a.student_answer}
                explanation={a.explanation}
              />
              {a.q_type === 'short' && a.ai_feedback && a.is_correct != null && (
                <div className="border-t pt-4">
                  <h3 className="mb-2 font-semibold">
                    {a.teacher_override_score != null ? '教师复核与评分反馈' : '分步评分反馈'}
                  </h3>
                  <MathText className="leading-7" text={a.ai_feedback} />
                </div>
              )}
              <div className="row justify-end border-t border-line pt-3">
                <TutorTrigger
                  questionId={a.question_id}
                  stem={a.stem}
                  knowledgePoint={a.knowledge_point}
                  wrongAnswer={a.is_correct === false ? a.student_answer : ''}
                />
              </div>
            </article>
          ))}
        </>
      )}
    </div>
  )
}
