import { useSearchParams } from 'react-router-dom'
import { useRef, useState } from 'react'
import { ArrowRight, ChartNoAxesCombined, Check, RotateCcw, Sparkles } from 'lucide-react'
import { api, errorMessage } from '../api'
import { TrajectoryChart } from '../Charts'
import { TutorTrigger } from '../TutorPanel'
import { ErrorNotice, MathText, PageTitle, TaskProgress, useWorkspace } from '../ui'
import type {
  AdaptiveAnswerRequest,
  AdaptiveStartRequest,
  AdaptiveTopupRequest,
  AsyncTaskOut,
} from '../types'
import {
  ChoiceList,
  Explanation,
  levels,
  subjects,
  SubjectFilter,
  useInitialSubject,
  Verdict,
} from './Practice'
import type { Question } from './Practice'
import type { StudentQuiz } from './Exams'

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

export default function Adaptive() {
  const { user, provinces, notify } = useWorkspace()
  const generation = useRef(0)
  const [, setParams] = useSearchParams()
  const subject = (useInitialSubject() || 'math') as AdaptiveStartRequest['subject']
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
  const next = extra || response?.next_question
  const trajectory = session?.trajectory || []
  const chart = response && next ? [...trajectory, next.difficulty] : trajectory
  const q = session?.question

  function reset() {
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
      if (data.pool_exhausted && !generating && !extra && !retryQuiz) await topup(data.target_next_difficulty)
    } catch (e) {
      if (generation.current === request) setError(errorMessage(e))
    } finally {
      if (generation.current === request) setBusy(false)
    }
  }

  function advance() {
    if (!next || !response) return
    setSession({
      question: next,
      current_difficulty: next.difficulty,
      answered_question_ids: answered,
      trajectory: extra ? [...trajectory, next.difficulty] : response.trajectory,
    })
    setExtra(undefined)
    setResponse(undefined)
    setAnswer('')
    setTask('')
    setRetryQuiz(undefined)
    setError('')
    window.scrollTo(0, 0)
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
    <button
      className="btn"
      disabled={busy || generating || !!extra}
      onClick={() =>
        topup(response?.pool_exhausted ? response.target_next_difficulty : (q?.difficulty ?? level))
      }
    >
      <Sparkles size={16} />
      {generating ? '正在补充新题' : extra ? '新题已就绪' : 'AI 补充同难度新题'}
    </button>
  )

  return (
    <div className="stack">
      <PageTitle title="自适应刷题" description="根据每次作答调整下一题的难度，答错的题目自动收录到错题本。">
        {(session || task) && (
          <button className="btn" disabled={busy || (generating && !task)} onClick={reset}>
            <RotateCcw size={15} />
            重新设置
          </button>
        )}
      </PageTitle>
      {!session || !q ? (
        <section className="card stack">
          <div className="row justify-between">
            <h2 className="section-title">设置练习</h2>
            <span className="badge">
              {provinces.find((p) => p.code === user.province_code)?.name || user.province_code}
            </span>
          </div>
          <div className="row">
            <span className="font-medium">练习学科</span>
            <SubjectFilter
              value={subject}
              all={false}
              disabled={busy || generating}
              onChange={(s) => {
                reset()
                setParams({ subject: s }, { replace: true })
              }}
            />
          </div>
          <fieldset disabled={busy || generating}>
            <legend className="mb-3 font-medium">起始难度</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  onClick={() => setLevel(n)}
                  aria-pressed={level === n}
                  className="practice-level"
                >
                  <span className="flex items-center justify-between font-semibold">
                    {levels[n]} · Level {n} {n === level && <Check size={17} />}
                  </span>
                  <span className="muted mt-2 block text-[13px]">
                    {['', '熟悉概念与基础公式', '练习常见题型与方法', '挑战综合应用题'][n]}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
          {progress}
          {retry}
          <div className="row justify-between border-t pt-5">
            <p className="muted text-[13px]">优先匹配当前考区，题量不足时选用相近难度的题目。</p>
            <div className="row">
              {(error || task) && topupButton}
              <button className="btn primary" disabled={busy || generating} onClick={start}>
                开始练习
                <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </section>
      ) : (
        <div className="practice-split">
          <section className="card stack">
            <div className="row justify-between">
              <div className="row">
                <strong className="text-base">第 {trajectory.length} 题</strong>
                <span className="badge blue">
                  {levels[q.difficulty]} Level {q.difficulty}
                </span>
              </div>
              <span className="muted text-[13px]">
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
                <div className="row justify-between">
                  <Verdict correct={response.graded.is_correct} />
                  <div className="row gap-3">
                    {next && <span className="muted text-[13px]">下一题 · Level {next.difficulty}</span>}
                    <TutorTrigger
                      questionId={q.id}
                      stem={q.stem}
                      knowledgePoint={q.knowledge_point}
                      wrongAnswer={response.graded.is_correct ? '' : answer}
                    />
                  </div>
                </div>
                <Explanation
                  answer={response.graded.correct_answer}
                  explanation={response.graded.explanation}
                />
                {response.pool_exhausted && !extra && (
                  <p className="muted">本轮题库已答完，可补充新题或重新设置练习。</p>
                )}
              </>
            )}
            {progress}
            {retry}
            <div className="row justify-between border-t pt-5">
              {topupButton}
              {response ? (
                <button className="btn primary" disabled={!next || generating} onClick={advance}>
                  下一题
                  <ArrowRight size={16} />
                </button>
              ) : (
                <button className="btn primary" disabled={!answer || busy} onClick={grade}>
                  提交答案
                </button>
              )}
            </div>
          </section>
          <aside className="card practice-rail">
            <h2 className="section-title flex items-center gap-2">
              <ChartNoAxesCombined size={18} />
              难度轨迹
            </h2>
            <div className="my-5 flex gap-8 tabular-nums">
              <div>
                <p className="muted mb-1 text-xs">正确 / 已答</p>
                <strong className="text-2xl">{correct}</strong> / {answered.length}
              </div>
              <div>
                <p className="muted mb-1 text-xs">正确率</p>
                <strong className="text-2xl text-[var(--teal)]">
                  {answered.length ? Math.round((correct / answered.length) * 100) + '%' : '—'}
                </strong>
              </div>
            </div>
            <TrajectoryChart values={chart} />
          </aside>
        </div>
      )}
    </div>
  )
}
