import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  Check,
  RotateCcw,
  PencilLine,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { TrajectoryChart } from '../Charts'
import { confirmAction, SegmentedControl, TactileButton } from '../design'
import { TutorTrigger } from '../TutorPanel'
import type {
  AdaptiveAnswerRequest,
  AdaptiveStartRequest,
  AdaptiveTopupRequest,
  AsyncTaskOut,
} from '../types'
import { ErrorNotice, MathText, TaskProgress, useWorkspace } from '../ui'
import type { StudentQuiz } from './Exams'
import { ChoiceList, Explanation, levels, subjects, useInitialSubject, Verdict, type Question } from './Practice'

type Subject = AdaptiveStartRequest['subject']

type Session = {
  question: Question
  trajectory: number[]
  answered_question_ids: number[]
  current_difficulty: number
}
type Response = Pick<Session, 'trajectory' | 'answered_question_ids'> & {
  graded: { is_correct: boolean; correct_answer: string; explanation: string }
  target_next_difficulty: number
  pool_exhausted: boolean
  next_question: Question | null
}

const SUBJECT_SEGMENTS: ReadonlyArray<{ value: Subject; label: string }> = [
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

const LEVEL_HINTS: Record<number, string> = {
  1: '熟悉核心概念与基础公式',
  2: '练习高考常见题型与通法',
  3: '挑战综合应用与压轴变式',
}

// Successive polygon constructions, drawn on the same compass circle.
function LevelPlate({ level }: { level: number }) {
  const count = [0, 3, 5, 9][level]
  const points = Array.from({ length: count }, (_, i) => {
    const theta = i * 2 * Math.PI / count
    return { x: 100 + 46 * Math.sin(theta), y: 58 - 46 * Math.cos(theta) }
  })
  return <svg className="level-plate" aria-hidden="true" viewBox="0 0 200 116" fill="none" stroke="currentColor" strokeWidth=".7">
    <path d="M18 58H182 M100 2V114 M54 6V110 M146 6V110 M43 12H157 M43 104H157"
      strokeDasharray="2 3" opacity=".45" />
    <circle cx="100" cy="58" r="46" />
    <circle cx="100" cy="58" r="49" strokeDasharray="1 3" opacity=".6" />
    {points.map((p,i) => <g key={i}>
      <path d={'M100 58L' + p.x + ' ' + p.y} opacity=".55" />
      {points.slice(i+1).map((end,j) => <line key={j} x1={p.x} y1={p.y} x2={end.x} y2={end.y}/>)}
      <circle cx={p.x} cy={p.y} r="1.6" fill="var(--surface)"/>
    </g>)}
    <circle cx="100" cy="58" r="3" fill="var(--exam-accent)" stroke="none"/>
  </svg>
}

export default function Adaptive({ embedded = false }: { embedded?: boolean }) {
  const { user, provinces, notify, navigate } = useWorkspace()
  const generation = useRef(0)
  const [, setParams] = useSearchParams()
  const subject = (useInitialSubject() || 'math') as Subject
  const [level, setLevel] = useState(2)
  const [session, setSession] = useState<Session>()
  const [answer, setAnswer] = useState('')
  const [response, setResponse] = useState<Response>()
  const [correct, setCorrect] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [task, setTask] = useState('')
  const [generating, setGenerating] = useState(false)
  const [extra, setExtra] = useState<Question>()
  const [retryQuiz, setRetryQuiz] = useState<number>()
  const context = { subject, province_code: user.province_code }
  const answered = response?.answered_question_ids ?? session?.answered_question_ids ?? []
  const next = response?.next_question ?? extra
  const trajectory = session?.trajectory || []
  const chart = response && next ? [...trajectory, next.difficulty] : trajectory
  const q = session?.question

  function resetImmediate() {
    if (generating) notify('新题将继续在后台生成，可在任务中心查看进度。')
    generation.current += 1
    setGenerating(false)
    setResponse(undefined)
    setSession(undefined)
    setCorrect(0)
    setError('')
    setTask('')
    setExtra(undefined)
    setRetryQuiz(undefined)
    setAnswer('')
  }

  async function requestReset() {
    if (answered.length > 0) {
      const ok = await confirmAction({
        title: '重新设置自适应练习？',
        description: `当前已完成 ${answered.length} 题，重设后本轮难度轨迹将清空（已答错题已自动收录至错题本）。`,
        confirmLabel: '确认重设',
        cancelLabel: '继续练习',
        tone: 'default',
      })
      if (!ok) return
    }
    resetImmediate()
  }

  async function start() {
    const request = ++generation.current
    setBusy(true)
    setError('')
    try {
      const body: AdaptiveStartRequest = { ...context, initial_difficulty: level }
      const { data } = await api.post<Session>('/api/adaptive/start', body)
      if (generation.current !== request) return
      setGenerating(false)
      setResponse(undefined)
      setCorrect(0)
      setTask('')
      setExtra(undefined)
      setRetryQuiz(undefined)
      setAnswer('')
      setSession(data)
    } catch (e) {
      if (generation.current === request) setError(errorMessage(e))
    } finally {
      if (generation.current === request) setBusy(false)
    }
  }

  async function topup(target: number) {
    const request = generation.current
    setError('')
    setTask('')
    setGenerating(true)
    setRetryQuiz(undefined)
    try {
      const body: AdaptiveTopupRequest = {
        ...context,
        target_difficulty: target,
        count: 3,
        knowledge_focus: q?.knowledge_point || '',
      }
      const { data } = await api.post<{ task_id: string }>('/api/adaptive/topup', body)
      if (generation.current !== request) return
      setTask(data.task_id)
    } catch (e) {
      if (generation.current !== request) return
      setError(errorMessage(e))
      setGenerating(false)
    }
  }

  async function loadNewQuiz(id: number) {
    const request = generation.current
    setError('')
    setGenerating(true)
    try {
      if (!id) throw new Error('补题任务未返回试卷编号，请重新补题。')
      const { data } = await api.get<StudentQuiz>('/api/quizzes/' + id)
      if (generation.current !== request) return
      const fresh = data.questions.find((item) => item.q_type === 'mcq' && !answered.includes(item.id))
      if (!fresh) throw new Error('这次没有生成可用的新题，请重新补题。')
      setRetryQuiz(undefined)
      if (session) setExtra(fresh)
      else {
        setTask('')
        setSession({
          question: fresh,
          answered_question_ids: [],
          current_difficulty: fresh.difficulty,
          trajectory: [fresh.difficulty],
        })
      }
    } catch (e) {
      if (generation.current !== request) return
      setError(errorMessage(e))
      setRetryQuiz(id)
    } finally {
      if (generation.current === request) setGenerating(false)
    }
  }

  async function grade() {
    if (!q || !session || !answer || response || busy) return
    const request = generation.current
    setBusy(true)
    setError('')
    try {
      const body: AdaptiveAnswerRequest = {
        ...context,
        question_id: q.id,
        student_answer: answer,
        current_difficulty: session.current_difficulty,
        answered_question_ids: session.answered_question_ids,
        trajectory,
      }
      const { data } = await api.post<Response>('/api/adaptive/answer', body)
      if (generation.current !== request) return
      setResponse(data)
      if (data.graded.is_correct) setCorrect((n) => n + 1)
    } catch (e) {
      if (generation.current === request) setError(errorMessage(e))
    } finally {
      if (generation.current === request) setBusy(false)
    }
  }

  function advance() {
    if (!next || !response) return
    const usingExtra = !response.next_question && Boolean(extra)
    setSession({
      question: next,
      current_difficulty: next.difficulty,
      answered_question_ids: answered,
      trajectory: usingExtra ? [...trajectory, next.difficulty] : response.trajectory,
    })
    if (usingExtra || extra?.id === next.id) setExtra(undefined)
    setResponse(undefined)
    setAnswer('')
    setTask('')
    setRetryQuiz(undefined)
    setError('')
    window.scrollTo(0, 0)
  }

  function openInLearn(question: Question, graded?: Response['graded']) {
    const compactStem = question.stem.replace(/\s+/g, ' ').trim().slice(0, 180)
    const parts = [
      `请帮我复盘这道${subjects[subject]}自适应题（考点：${question.knowledge_point || '综合'}）：${compactStem}`,
    ]
    if (graded && !graded.is_correct) {
      parts.push(
        `我选了「${answer || '未作答'}」，参考答案是「${graded.correct_answer}」，请指出错因并总结通法。`,
      )
    }
    const qs = new URLSearchParams({ q: parts.join(' '), subject })
    navigate(`/learn?${qs.toString()}`)
  }

  const progress = task && (
    <TaskProgress
      id={task}
      onFailure={() => setGenerating(false)}
      onSuccess={(result: AsyncTaskOut) => void loadNewQuiz(Number(result.result?.quiz_id))}
    />
  )
  const retry = (
    <ErrorNotice error={error} retry={retryQuiz ? () => void loadNewQuiz(retryQuiz) : undefined} />
  )
  const topupButton = (
    <TactileButton
      variant="outline"
      size="sm"
      disabled={busy || generating || !!extra}
      loading={generating}
      iconLeft={<PencilLine size={14} />}
      onClick={() =>
        void topup(response?.pool_exhausted ? response.target_next_difficulty : (q?.difficulty ?? level))
      }
    >
      {generating ? '正在补充新题' : extra ? '新题已就绪' : '生成 3 道补充题'}
    </TactileButton>
  )

  const provinceLabel =
    provinces.find((p) => p.code === user.province_code)?.name || user.province_code

  return (
    <div className="adaptive-folio mx-auto max-w-6xl space-y-6 pb-14">
      {/* Style C Masthead */}
      <header className="space-y-3 border-b border-[var(--line)] pb-5 pt-1">
        <div className="flex items-center justify-between gap-4">
          <div className="orrery-section-num">自适应阶梯训练</div>
          <Link
            to="/exams"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--indigo)]"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            测验目录
          </Link>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-1.5">
            {embedded ? (
              <h2
                className="m-0 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] sm:text-[28px]"
                style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
              >
                自适应练习
              </h2>
            ) : (
              <h1
                className="m-0 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] sm:text-[30px]"
                style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
              >
                自适应练习
              </h1>
            )}
            <p className="m-0 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
              难度随答题情况调整，答错的题会保存在错题本里。
            </p>
          </div>
          {(session || task) && (
            <TactileButton
              variant="outline"
              size="sm"
              disabled={busy || (generating && !task)}
              iconLeft={<RotateCcw size={14} />}
              onClick={() => void requestReset()}
            >
              重新设置
            </TactileButton>
          )}
        </div>
      </header>

      {!session || !q ? (
        <section className="card stack">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3.5">
            <h2 className="section-title">设置本轮练习</h2>
            <span className="rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--bg)] px-2.5 py-0.5 text-caption text-[var(--ink-2)]">
              目标考区 · {provinceLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3.5">
            <span className="text-[14px] font-medium text-[var(--ink)]">练习学科</span>
            <SegmentedControl
              options={SUBJECT_SEGMENTS}
              value={subject}
              onChange={(s) => {
                if (busy || generating) return
                resetImmediate()
                setParams({ subject: s }, { replace: true })
              }}
              size="sm"
              tone="indigo"
              ariaLabel="选择自适应练习学科"
            />
          </div>

          <fieldset disabled={busy || generating} className="space-y-3 border-0 p-0">
            <legend className="text-[14px] font-medium text-[var(--ink)]">起始难度</legend>
            <div className="level-plates">
              {[1, 2, 3].map((n) => {
                const active = level === n
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setLevel(n)}
                    aria-pressed={active}
                    className="level-option"
                  >
                    <LevelPlate level={n}/>
                    <span
                      className="flex items-center justify-between text-[15px] font-semibold"
                      style={{ color: active ? 'var(--indigo)' : 'var(--ink)' }}
                    >
                      <span className="orrery-tabular">
                        <span className="exam-index">0{n}</span> {levels[n]}
                      </span>
                      {active && <Check size={16} />}
                    </span>
                    <span className="mt-1.5 block text-[13px] text-[var(--muted)]">
                      {LEVEL_HINTS[n]}
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          {progress}
          {retry}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
            <p className="m-0 text-[13px] text-[var(--muted)]">
              优先匹配当前考区真题，题量不足时自动选用相近难度题源。
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              {(error || task) && topupButton}
              <TactileButton
                variant="primary"
                size="md"
                loading={busy}
                disabled={generating}
                iconRight={<ArrowRight size={15} />}
                onClick={() => void start()}
              >
                开始练习
              </TactileButton>
            </div>
          </div>
        </section>
      ) : (
        <div className="practice-split">
          <section className="card stack">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <strong
                  className="orrery-tabular text-base text-[var(--ink)]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  第 {trajectory.length} 题
                </strong>
                <span className="badge blue orrery-tabular">
                  {levels[q.difficulty]} · Level {q.difficulty}
                </span>
              </div>
              <span className="text-[13px] text-[var(--muted)]">
                {subjects[subject]} · <MathText text={q.knowledge_point} />
              </span>
            </div>

            <MathText className="stem" text={q.stem} />

            <ChoiceList
              options={q.options}
              value={answer}
              onChange={setAnswer}
              correct={response?.graded.correct_answer}
              disabled={busy}
            />

            {response && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
                  <Verdict correct={response.graded.is_correct} />
                  <div className="flex flex-wrap items-center gap-2.5">
                    {next && (
                      <span className="orrery-tabular text-caption text-[var(--muted)]">
                        下一题 · Level {next.difficulty}
                      </span>
                    )}
                    <TutorTrigger
                      questionId={q.id}
                      stem={q.stem}
                      knowledgePoint={q.knowledge_point}
                      wrongAnswer={response.graded.is_correct ? '' : answer}
                    />
                    <TactileButton
                      variant={response.graded.is_correct ? 'outline' : 'vermilion'}
                      size="sm"
                      iconRight={<ArrowUpRight size={14} />}
                      onClick={() => openInLearn(q, response.graded)}
                    >
                      带本题去讲堂追问
                    </TactileButton>
                  </div>
                </div>

                <Explanation
                  answer={response.graded.correct_answer}
                  explanation={response.graded.explanation}
                />

                {response.pool_exhausted && !extra && (
                  <p className="orrery-marginalia m-0">
                    本轮可用题目已答完。可以重设练习，或点下方按钮调用模型补题。
                  </p>
                )}
              </>
            )}

            {progress}
            {retry}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
              {topupButton}
              {response ? (
                <TactileButton
                  variant="primary"
                  size="md"
                  disabled={!next || generating}
                  iconRight={<ArrowRight size={15} />}
                  onClick={advance}
                >
                  下一题
                </TactileButton>
              ) : (
                <TactileButton
                  variant="primary"
                  size="md"
                  loading={busy}
                  disabled={!answer}
                  onClick={() => void grade()}
                >
                  提交答案
                </TactileButton>
              )}
            </div>
          </section>

          <aside className="card practice-rail">
            <h2 className="section-title flex items-center gap-2">
              <ChartNoAxesCombined size={17} className="text-[var(--indigo)]" aria-hidden="true" />
              难度轨迹
            </h2>
            <div className="my-5 flex gap-8 orrery-tabular">
              <div>
                <p className="mb-1 text-caption text-[var(--muted)]">正确 / 已答</p>
                <strong className="text-2xl text-[var(--ink)]">{correct}</strong>
                <span className="text-[var(--muted)]"> / {answered.length}</span>
              </div>
              <div>
                <p className="mb-1 text-caption text-[var(--muted)]">正确率</p>
                <strong className="text-2xl text-[var(--emerald)]">
                  {answered.length ? Math.round((correct / answered.length) * 100) + '%' : '—'}
                </strong>
              </div>
            </div>
            <TrajectoryChart values={chart} />
            {answered.length > correct && <Link className="link" to="/me/review?kind=wrong">
              去错题本复习 <ArrowRight size={14} />
            </Link>}
          </aside>
        </div>
      )}
    </div>
  )
}
