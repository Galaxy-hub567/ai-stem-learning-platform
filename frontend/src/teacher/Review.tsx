import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Minus,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import {
  NumberTicker,
  SearchCombobox,
  SegmentedControl,
  TactileButton,
  type SearchComboboxOption,
} from '../design'
import { stripOptionPrefix } from '../option'
import {
  Empty,
  ErrorNotice,
  Loading,
  MathText,
  plainMathLabel,
  useLoad,
  useWorkspace,
} from '../ui'
import type { QuizSummaryOut, RubricStepSchema } from '../types'
import { compactDate, ExportScores, Field, localDate, Status, subjects } from './shared'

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

type QueueFilter = 'all' | 'pending' | 'graded'

const QUICK_COMMENTS = [
  '步骤清晰完整',
  '思路正确，计算有误',
  '缺少关键推导步骤',
  '符号或单位疏漏',
] as const

function buildPresets(maxScore: number): number[] {
  if (!Number.isFinite(maxScore) || maxScore <= 0) return [0]
  const raw = [0, maxScore * 0.25, maxScore * 0.5, maxScore * 0.75, maxScore]
  const rounded = raw.map((v) => Math.round(v * 2) / 2)
  const unique = Array.from(new Set(rounded.filter((v) => v >= 0 && v <= maxScore)))
  if (!unique.includes(maxScore)) unique.push(maxScore)
  return unique.sort((a, b) => a - b)
}

function defaultQuestionIndex(answers: Answer[]): number {
  const unreviewedShort = answers.findIndex(
    (a) => a.q_type === 'short' && a.teacher_override_score == null,
  )
  if (unreviewedShort >= 0) return unreviewedShort
  const anyShort = answers.findIndex((a) => a.q_type === 'short')
  if (anyShort >= 0) return anyShort
  return 0
}

export default function Review() {
  const [params, setParams] = useSearchParams()
  const { notify, provinces } = useWorkspace()

  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all')
  const [studentQuery, setStudentQuery] = useState('')
  const [submissions, setSubmissions] = useState<Summary[]>([])
  const [paper, setPaper] = useState<Detail | null>(null)
  const [activeQIndex, setActiveQIndex] = useState(0)

  // Grading controls state for active question
  const [scoreInput, setScoreInput] = useState('')
  const [comment, setComment] = useState('')
  const [checkedSteps, setCheckedSteps] = useState<number[]>([])
  const [allowMcqOverride, setAllowMcqOverride] = useState(false)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [saveError, setSaveError] = useState('')

  const scoreFieldRef = useRef<HTMLInputElement | null>(null)
  const activeSubIdRef = useRef(0)
  const activePaperSubIdRef = useRef(0)
  const activeAnswerIdRef = useRef(0)
  const inFlightKeysRef = useRef<Set<string>>(new Set())

  const quizzesReq = useLoad(
    async () =>
      (await api.get<QuizSummaryOut[]>('/api/quizzes', { params: { status: 'published' } })).data,
    [],
  )

  const quizzes = quizzesReq.data ?? []
  const paramQuizId = Number(params.get('quiz'))
  const selectedQuiz = useMemo(
    () => quizzes.find((q) => q.id === paramQuizId) ?? quizzes[0],
    [quizzes, paramQuizId],
  )

  const provinceName = useMemo(() => {
    const map = new Map(provinces.map((p) => [p.code, p.name]))
    return (code: string) => map.get(code) ?? (code === 'ALL' ? '全国通用' : code)
  }, [provinces])

  const quizOptions = useMemo<SearchComboboxOption[]>(
    () =>
      quizzes.map((q) => ({
        value: String(q.id),
        label: plainMathLabel(q.title),
        group: subjects[q.subject] ?? q.subject,
        hint: `${provinceName(q.province_code)} · ${q.question_count} 题`,
        keywords: [q.subject, subjects[q.subject] ?? '', q.province_code, provinceName(q.province_code)],
      })),
    [quizzes, provinceName],
  )

  const submissionsReq = useLoad(
    async () =>
      selectedQuiz
        ? (await api.get<Summary[]>('/api/submissions/quiz/' + selectedQuiz.id)).data
        : [],
    [selectedQuiz?.id],
  )

  useEffect(() => {
    if (submissionsReq.data) {
      setSubmissions(submissionsReq.data)
    }
  }, [submissionsReq.data])

  const counts = useMemo(() => {
    let pending = 0
    let graded = 0
    for (const s of submissions) {
      if (s.status === 'pending_short_grading') pending += 1
      else graded += 1
    }
    return { all: submissions.length, pending, graded }
  }, [submissions])

  const filteredSubmissions = useMemo(() => {
    const q = studentQuery.trim().toLowerCase()
    return submissions.filter((s) => {
      if (queueFilter === 'pending' && s.status !== 'pending_short_grading') return false
      if (queueFilter === 'graded' && s.status === 'pending_short_grading') return false
      if (q) {
        const hay = `${s.student_name} ${s.student_id} ${provinceName(s.student_province)}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [submissions, queueFilter, studentQuery, provinceName])

  const paramSubId = Number(params.get('submission'))
  const activeSubId = useMemo(() => {
    if (!submissions.length && submissionsReq.loading) {
      return paramSubId > 0 ? paramSubId : 0
    }
    if (!filteredSubmissions.length) return 0
    if (paramSubId > 0 && filteredSubmissions.some((s) => s.submission_id === paramSubId)) {
      return paramSubId
    }
    return filteredSubmissions[0].submission_id
  }, [paramSubId, submissions.length, submissionsReq.loading, filteredSubmissions])

  const selectSubmission = useCallback(
    (subId: number) => {
      if (!selectedQuiz) return
      setParams({ quiz: String(selectedQuiz.id), submission: String(subId) }, { replace: true })
    },
    [selectedQuiz, setParams],
  )

  const detailReq = useLoad(
    async () => (activeSubId > 0 ? (await api.get<Detail>('/api/submissions/' + activeSubId)).data : null),
    [activeSubId],
  )

  useEffect(() => {
    if (!detailReq.data) {
      if (!detailReq.loading) setPaper(null)
      return
    }
    if (activeSubId > 0 && detailReq.data.submission_id !== activeSubId) {
      return
    }
    setPaper(detailReq.data)
    setActiveQIndex(defaultQuestionIndex(detailReq.data.answers))
  }, [activeSubId, detailReq.data, detailReq.loading])

  const paperMatchesActive = Boolean(paper && activeSubId > 0 && paper.submission_id === activeSubId)
  const switchingPaper = detailReq.loading || (activeSubId > 0 && !detailReq.error && !paperMatchesActive)
  const activeAnswer = paperMatchesActive ? (paper?.answers[activeQIndex] ?? null) : null
  activeSubIdRef.current = activeSubId
  activePaperSubIdRef.current = paperMatchesActive ? (paper?.submission_id ?? 0) : 0
  activeAnswerIdRef.current = activeAnswer?.answer_id ?? 0
  const activeSaveKey =
    paperMatchesActive && paper && activeAnswer
      ? `${paper.submission_id}:${activeAnswer.answer_id}`
      : null
  const saving = Boolean(activeSaveKey && savingKey === activeSaveKey)

  // Sync grading form whenever the active question changes
  useEffect(() => {
    if (!activeAnswer) {
      setScoreInput('')
      setComment('')
      setCheckedSteps([])
      setAllowMcqOverride(false)
      setSaveError('')
      return
    }
    setScoreInput(String(activeAnswer.score))
    setComment('')
    setCheckedSteps([])
    setAllowMcqOverride(false)
    setSaveError('')
  }, [activeAnswer?.answer_id, activeAnswer?.score])

  const activeSubIndex = useMemo(
    () => filteredSubmissions.findIndex((s) => s.submission_id === activeSubId),
    [filteredSubmissions, activeSubId],
  )
  const hasPrevSub = activeSubIndex > 0
  const hasNextSub = activeSubIndex >= 0 && activeSubIndex < filteredSubmissions.length - 1

  const goPrevSub = useCallback(() => {
    if (!hasPrevSub) return
    const target = filteredSubmissions[activeSubIndex - 1]
    if (target) selectSubmission(target.submission_id)
  }, [activeSubIndex, filteredSubmissions, hasPrevSub, selectSubmission])

  const goNextSub = useCallback(() => {
    if (!hasNextSub) return
    const target = filteredSubmissions[activeSubIndex + 1]
    if (target) selectSubmission(target.submission_id)
  }, [activeSubIndex, filteredSubmissions, hasNextSub, selectSubmission])

  const toggleRubricStep = useCallback(
    (stepIndex: number) => {
      if (!activeAnswer) return
      setCheckedSteps((prev) => {
        const next = prev.includes(stepIndex)
          ? prev.filter((i) => i !== stepIndex)
          : [...prev, stepIndex]
        const summed = next.reduce((acc, idx) => acc + (activeAnswer.rubric[idx]?.points ?? 0), 0)
        const clamped = Math.min(activeAnswer.max_score, Math.max(0, Number(summed.toFixed(1))))
        setScoreInput(String(clamped))
        return next
      })
    },
    [activeAnswer],
  )

  const nudgeScore = useCallback(
    (delta: number) => {
      if (!activeAnswer) return
      const trimmed = scoreInput.trim()
      const current = trimmed === '' ? NaN : Number(trimmed)
      const base = Number.isFinite(current) ? current : activeAnswer.score
      const next = Math.min(activeAnswer.max_score, Math.max(0, Number((base + delta).toFixed(1))))
      setScoreInput(String(next))
    },
    [activeAnswer, scoreInput],
  )

  const submitOverride = useCallback(
    async (advanceNext: boolean) => {
      if (detailReq.loading || !activeAnswer || !paper || paper.submission_id !== activeSubId) return
      const targetSubmissionId = paper.submission_id
      const targetAnswerId = activeAnswer.answer_id
      const reqKey = `${targetSubmissionId}:${targetAnswerId}`
      if (inFlightKeysRef.current.has(reqKey)) return

      const rawScore = scoreInput.trim()
      if (!rawScore) {
        setSaveError(`请输入 0 至 ${activeAnswer.max_score} 之间的复核分数。`)
        scoreFieldRef.current?.focus()
        return
      }
      const parsed = Number(rawScore)
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > activeAnswer.max_score) {
        setSaveError(`复核分数需在 0 至 ${activeAnswer.max_score} 分之间。`)
        scoreFieldRef.current?.focus()
        return
      }

      inFlightKeysRef.current.add(reqKey)
      setSavingKey(reqKey)
      setSaveError('')
      try {
        const trimmedComment = comment.trim()
        const { data } = await api.put<ScoreUpdate>('/api/answers/' + targetAnswerId + '/override', {
          override_score: parsed,
          teacher_comment: trimmedComment || null,
        })

        const newPct = data.max_score
          ? Math.round((data.new_total_score / data.max_score) * 1000) / 10
          : 0

        setSubmissions((prev) =>
          prev.map((s) =>
            s.submission_id === targetSubmissionId
              ? {
                  ...s,
                  total_score: data.new_total_score,
                  accuracy_pct: newPct,
                  status: 'graded',
                }
              : s,
          ),
        )

        const stillSameSubmission =
          activeSubIdRef.current === targetSubmissionId &&
          activePaperSubIdRef.current === targetSubmissionId
        const stillSameAnswer = stillSameSubmission && activeAnswerIdRef.current === targetAnswerId

        if (stillSameSubmission) {
          setPaper((prev) =>
            prev && prev.submission_id === targetSubmissionId
              ? {
                  ...prev,
                  total_score: data.new_total_score,
                  status: 'graded',
                  accuracy_pct: newPct,
                  answers: prev.answers.map((a) =>
                    a.answer_id === data.answer_id
                      ? {
                          ...a,
                          score: data.teacher_override_score,
                          teacher_override_score: data.teacher_override_score,
                          is_correct: data.teacher_override_score >= a.max_score * 0.6,
                          ai_feedback: [
                            a.ai_feedback,
                            trimmedComment ? '【教师复核】' + trimmedComment : '',
                          ]
                            .filter(Boolean)
                            .join('\n'),
                        }
                      : a,
                  ),
                }
              : prev,
          )
        }

        if (stillSameAnswer) {
          setScoreInput(String(data.teacher_override_score))
          setComment('')
        }

        notify(`已复核，总分更新为 ${data.new_total_score} / ${data.max_score} 分`)

        if (advanceNext && stillSameSubmission) {
          if (hasNextSub) {
            const nextItem = filteredSubmissions[activeSubIndex + 1]
            if (nextItem) selectSubmission(nextItem.submission_id)
          } else {
            notify('已保存，当前已是列表最后一份答卷')
          }
        }
      } catch (e) {
        const msg = errorMessage(e)
        if (
          activeSubIdRef.current === targetSubmissionId &&
          activeAnswerIdRef.current === targetAnswerId
        ) {
          setSaveError(msg)
        } else {
          notify(msg, 'error')
        }
      } finally {
        inFlightKeysRef.current.delete(reqKey)
        setSavingKey((cur) => (cur === reqKey ? null : cur))
      }
    },
    [
      activeAnswer,
      activeSubIndex,
      comment,
      filteredSubmissions,
      hasNextSub,
      activeSubId,
      detailReq.loading,
      notify,
      paper,
      scoreInput,
      selectSubmission,
    ],
  )

  // Keyboard ergonomics: J/K switch student, [/] switch question, Ctrl+Enter saves & goes next
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      if (document.querySelector('[aria-modal="true"]')) return

      const target = event.target as HTMLElement | null
      const inEditable = Boolean(
        target && (target.closest('input, textarea, select') || target.isContentEditable),
      )

      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        if (!switchingPaper && activeAnswer && (activeAnswer.q_type === 'short' || allowMcqOverride)) {
          event.preventDefault()
          void submitOverride(true)
        }
        return
      }

      if (inEditable || event.ctrlKey || event.metaKey || event.altKey) return

      if (event.key === 'j' || event.key === 'J') {
        if (hasNextSub) {
          event.preventDefault()
          goNextSub()
        }
      } else if (event.key === 'k' || event.key === 'K') {
        if (hasPrevSub) {
          event.preventDefault()
          goPrevSub()
        }
      } else if (event.key === ']') {
        if (!switchingPaper && paper && activeQIndex < paper.answers.length - 1) {
          event.preventDefault()
          setActiveQIndex((i) => Math.min(paper.answers.length - 1, i + 1))
        }
      } else if (event.key === '[') {
        if (!switchingPaper && paper && activeQIndex > 0) {
          event.preventDefault()
          setActiveQIndex((i) => Math.max(0, i - 1))
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    activeAnswer,
    activeQIndex,
    allowMcqOverride,
    goNextSub,
    goPrevSub,
    hasNextSub,
    hasPrevSub,
    paper,
    submitOverride,
    switchingPaper,
  ])

  const activeIsShort = activeAnswer?.q_type === 'short'
  const activeReviewed = activeAnswer?.teacher_override_score != null
  const activeWaitingAi = Boolean(activeAnswer?.ai_feedback?.startsWith('等待后台 AI'))
  const displayFeedback = useMemo(() => {
    if (!activeAnswer) return ''
    if (activeReviewed && activeWaitingAi) {
      return activeAnswer.ai_feedback.split('\n').slice(1).join('\n').trim()
    }
    return activeAnswer.ai_feedback
  }, [activeAnswer, activeReviewed, activeWaitingAi])

  const presets = useMemo(
    () => (activeAnswer ? buildPresets(activeAnswer.max_score) : []),
    [activeAnswer],
  )

  return (
    <div className="tw-page">
      <header className="tw-masthead">
        <div className="tw-masthead__copy">
          <div className="tw-masthead__kicker">
            <span className="orrery-section-num">批阅工作台</span>
          </div>
          <h1 className="tw-masthead__title">答卷复核</h1>
          <p className="tw-masthead__desc">
            三栏对照批阅：左栏切换学生队列，中栏阅览原卷与 LaTeX 作答，右栏核对采分点并一键保存跳下一份。
          </p>
        </div>
        <div className="tw-masthead__actions">
          <div className="hidden xl:flex items-center gap-2 text-caption muted mr-2">
            <span className="inline-flex items-center gap-1">
              <kbd className="tw-kbd">J</kbd>
              <kbd className="tw-kbd">K</kbd>
              换卷
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="tw-kbd">[</kbd>
              <kbd className="tw-kbd">]</kbd>
              换题
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="tw-kbd">Ctrl</kbd>+<kbd className="tw-kbd">↵</kbd>
              保存并下一份
            </span>
          </div>
          {selectedQuiz && <ExportScores quizId={selectedQuiz.id} />}
          {selectedQuiz && (
            <TactileButton
              variant="outline"
              size="sm"
              iconLeft={<RefreshCw size={14} />}
              onClick={() => {
                submissionsReq.reload()
                if (activeSubId > 0) detailReq.reload()
              }}
            >
              刷新
            </TactileButton>
          )}
        </div>
      </header>

      {quizzesReq.loading && !quizzesReq.data ? (
        <Loading />
      ) : quizzesReq.error ? (
        <ErrorNotice error={quizzesReq.error} retry={quizzesReq.reload} />
      ) : !selectedQuiz ? (
        <section className="tw-panel tw-panel--padded">
          <Empty title="还没有已发布的试卷" description="请先在试卷工坊创建并发布试卷，学生提交后即可在此批阅。" />
        </section>
      ) : (
        <>
          {/* Compact Top Workbench Bar */}
          <div className="tw-review-bar">
            <div className="tw-review-bar__left">
              <span className="text-caption font-medium muted shrink-0">当前试卷</span>
              <div className="tw-review-bar__quiz">
                <SearchCombobox
                  size="sm"
                  ariaLabel="选择已发布试卷"
                  value={String(selectedQuiz.id)}
                  onChange={(nextId) => setParams({ quiz: nextId }, { replace: true })}
                  options={quizOptions}
                  placeholder="选择试卷…"
                  searchPlaceholder="搜索试卷标题或学科…"
                  emptyText="未找到匹配试卷"
                />
              </div>
              <span className="text-caption muted orrery-tabular hidden sm:inline">
                {subjects[selectedQuiz.subject]} · {provinceName(selectedQuiz.province_code)} ·{' '}
                {selectedQuiz.question_count} 题
              </span>
            </div>
            <div className="tw-review-bar__right">
              <SegmentedControl<QueueFilter>
                size="xs"
                tone="vermilion"
                ariaLabel="按批阅状态筛选答卷"
                value={queueFilter}
                onChange={setQueueFilter}
                options={[
                  { value: 'all', label: '全部', badge: counts.all },
                  { value: 'pending', label: '待批改', badge: counts.pending || undefined },
                  { value: 'graded', label: '已批阅', badge: counts.graded || undefined },
                ]}
              />
            </div>
          </div>

          {submissionsReq.error ? (
            <ErrorNotice error={submissionsReq.error} retry={submissionsReq.reload} />
          ) : submissionsReq.loading && !submissionsReq.data ? (
            <Loading />
          ) : !submissions.length ? (
            <section className="tw-panel tw-panel--padded">
              <Empty
                title="这份试卷还没有学生提交答卷"
                description="学生提交作答后，答卷会自动汇入左侧队列供逐题核分。"
              />
            </section>
          ) : (
            /* 3-Column Linear-Grade Desktop Grading Workbench */
            <div className="tw-review-shell">
              {/* COLUMN 1: Student Submission Queue */}
              <aside className="tw-review-col" aria-label="学生答卷队列">
                <div className="tw-review-col__head">
                  <span className="tw-review-col__title">
                    <span>学生答卷</span>
                  </span>
                  <span className="font-mono text-caption muted orrery-tabular">
                    {activeSubIndex >= 0 ? `${activeSubIndex + 1}/` : ''}
                    {filteredSubmissions.length}
                  </span>
                </div>
                <div className="px-3 py-2 border-b border-[var(--line)]">
                  <div className="tw-search-input !min-w-0 !max-w-none">
                    <Search size={13} className="tw-search-input__icon" />
                    <input
                      type="search"
                      aria-label="筛选学生姓名"
                      placeholder="搜索学生姓名或考区…"
                      value={studentQuery}
                      onChange={(e) => setStudentQuery(e.target.value)}
                    />
                  </div>
                </div>
                <div className="tw-review-col__scroll" data-scroll-area="true">
                  {!filteredSubmissions.length ? (
                    <div className="p-4 text-center text-caption muted">当前筛选条件下无匹配答卷</div>
                  ) : (
                    filteredSubmissions.map((s) => {
                      const active = s.submission_id === activeSubId
                      const isPending = s.status === 'pending_short_grading'
                      return (
                        <button
                          key={s.submission_id}
                          type="button"
                          className="tw-sub-row"
                          data-active={active ? 'true' : undefined}
                          onClick={() => selectSubmission(s.submission_id)}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{
                                  background: isPending ? 'var(--vermilion)' : 'var(--emerald)',
                                }}
                                aria-hidden="true"
                              />
                              <span className="tw-sub-row__name truncate">{s.student_name}</span>
                            </div>
                            <div className="tw-sub-row__meta truncate">
                              {provinceName(s.student_province)} · {compactDate(s.submitted_at, true)}
                            </div>
                          </div>
                          <div className="tw-sub-row__score">
                            <div className="text-[13px] font-semibold text-[var(--ink)]">
                              {s.total_score}
                              <span className="font-normal muted text-caption"> / {s.max_score}</span>
                            </div>
                            <div
                              className="text-caption"
                              style={{ color: isPending ? 'var(--vermilion)' : 'var(--muted)' }}
                            >
                              {isPending ? '简答待复核' : `${s.accuracy_pct}%`}
                            </div>
                          </div>
                        </button>
                      )
                    })
                  )}
                </div>
              </aside>

              {/* COLUMN 2: Original Student Paper + KaTeX */}
              <section className="tw-review-col" aria-label="学生作答与原题">
                {detailReq.error ? (
                  <div className="p-4">
                    <ErrorNotice error={detailReq.error} retry={detailReq.reload} />
                  </div>
                ) : switchingPaper ? (
                  <Loading />
                ) : !paper || !activeAnswer ? (
                  <div className="p-6">
                    <Empty title="请从左侧选择一份答卷" />
                  </div>
                ) : (
                  <>
                    <div className="tw-review-col__head">
                      <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
                        <span className="font-serif text-[15px] font-semibold text-[var(--ink)]">
                          {paper.student_name}
                        </span>
                        <Status status={paper.status} />
                        <span className="text-caption muted orrery-tabular hidden sm:inline">
                          {localDate(paper.submitted_at, true)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-sm font-mono orrery-tabular" aria-live="polite">
                          <strong className="text-base text-[var(--ink)]">
                            <NumberTicker value={paper.total_score} />
                          </strong>
                          <span className="muted"> / {paper.max_score}</span>
                          <span className="ml-1.5 badge blue">{paper.accuracy_pct}%</span>
                        </div>
                        <div className="inline-flex items-center gap-0.5">
                          <TactileButton
                            variant="ghost"
                            size="xs"
                            disabled={!hasPrevSub}
                            aria-label="上一份答卷"
                            title="上一份答卷 (K)"
                            onClick={goPrevSub}
                          >
                            <ChevronUp size={15} />
                          </TactileButton>
                          <TactileButton
                            variant="ghost"
                            size="xs"
                            disabled={!hasNextSub}
                            aria-label="下一份答卷"
                            title="下一份答卷 (J)"
                            onClick={goNextSub}
                          >
                            <ChevronDown size={15} />
                          </TactileButton>
                        </div>
                      </div>
                    </div>

                    {/* Question Navigator Strip */}
                    <div className="tw-qnav" role="tablist" aria-label="题号切换">
                      {paper.answers.map((ans, idx) => {
                        const isCur = idx === activeQIndex
                        const needsReview = ans.q_type === 'short' && ans.teacher_override_score == null
                        const dotColor = needsReview
                          ? 'var(--vermilion)'
                          : ans.is_correct === true
                            ? 'var(--emerald)'
                            : ans.is_correct === false
                              ? 'var(--crimson)'
                              : 'var(--brass)'
                        return (
                          <button
                            key={ans.answer_id}
                            type="button"
                            role="tab"
                            aria-selected={isCur}
                            data-active={isCur ? 'true' : undefined}
                            className="tw-qnav__pill"
                            onClick={() => setActiveQIndex(idx)}
                          >
                            <span
                              className="tw-qnav__dot"
                              style={{ background: dotColor }}
                              aria-hidden="true"
                            />
                            <span>{idx + 1}</span>
                            {ans.q_type === 'short' && (
                              <span className="text-caption opacity-80">简</span>
                            )}
                          </button>
                        )
                      })}
                      <div className="ml-auto inline-flex items-center gap-1">
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          disabled={activeQIndex <= 0}
                          aria-label="上一题"
                          onClick={() => setActiveQIndex((i) => Math.max(0, i - 1))}
                        >
                          <ChevronLeft size={14} />
                        </TactileButton>
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          disabled={activeQIndex >= paper.answers.length - 1}
                          aria-label="下一题"
                          onClick={() =>
                            setActiveQIndex((i) => Math.min(paper.answers.length - 1, i + 1))
                          }
                        >
                          <ChevronRight size={14} />
                        </TactileButton>
                      </div>
                    </div>

                    {/* Original Question + Student Answer + KaTeX */}
                    <div className="tw-review-col__scroll" data-scroll-area="true">
                      <article className="tw-paper-body">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="orrery-section-num">
                              第 {activeQIndex + 1} 题
                            </span>
                            <span className="badge">{activeIsShort ? '简答题' : '选择题'}</span>
                            <span className="text-caption muted">
                              <MathText text={activeAnswer.knowledge_point} />
                            </span>
                          </div>
                          <span
                            className="font-mono text-sm font-semibold orrery-tabular"
                            style={{
                              color:
                                activeAnswer.is_correct === null
                                  ? 'var(--muted)'
                                  : activeAnswer.is_correct
                                    ? 'var(--emerald)'
                                    : 'var(--crimson)',
                            }}
                          >
                            {activeAnswer.score} / {activeAnswer.max_score} 分
                          </span>
                        </div>

                        {/* Question Stem */}
                        <div className="stem">
                          <MathText text={activeAnswer.stem} />
                        </div>

                        {/* MCQ Options */}
                        {!!activeAnswer.options.length && (
                          <div className="tw-mcq-grid">
                            {activeAnswer.options.map((opt, idx) => {
                              const letter = 'ABCD'[idx] ?? String(idx + 1)
                              const isCorrectOpt = activeAnswer.correct_answer.trim().toUpperCase() === letter
                              const isPickedOpt = activeAnswer.student_answer.trim().toUpperCase() === letter
                              const cls =
                                isCorrectOpt
                                  ? 'tw-mcq-opt tw-mcq-opt--correct'
                                  : isPickedOpt && !isCorrectOpt
                                    ? 'tw-mcq-opt tw-mcq-opt--wrong'
                                    : 'tw-mcq-opt'
                              return (
                                <div key={idx} className={cls}>
                                  <strong
                                    className="font-mono text-caption mt-0.5 shrink-0"
                                    style={{
                                      color: isCorrectOpt
                                        ? 'var(--emerald)'
                                        : isPickedOpt
                                          ? 'var(--crimson)'
                                          : 'var(--muted)',
                                    }}
                                  >
                                    {letter}.
                                  </strong>
                                  <div className="min-w-0 flex-1">
                                    <MathText text={stripOptionPrefix(opt, letter)} />
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )}

                        {/* Student Original Answer */}
                        <div className="tw-answer-box tw-answer-box--student">
                          <div className="tw-answer-box__label">
                            <span>学生原始作答</span>
                            <span className="font-mono text-caption">{paper.student_name}</span>
                          </div>
                          <div className="leading-7 text-[var(--ink)] whitespace-pre-wrap">
                            <MathText text={activeAnswer.student_answer || '（未作答）'} />
                          </div>
                        </div>

                        {/* Reference Answer */}
                        <div className="tw-answer-box tw-answer-box--reference">
                          <div className="tw-answer-box__label">
                            <span>标准参考答案</span>
                          </div>
                          <div className="leading-7 text-[var(--ink)] whitespace-pre-wrap">
                            <MathText text={activeAnswer.correct_answer || '—'} />
                          </div>
                        </div>

                        {/* Explanation */}
                        {activeAnswer.explanation && (
                          <div className="teacher-inset">
                            <div className="text-caption font-semibold muted mb-2">试题解析</div>
                            <div className="text-[13.5px] leading-7 text-[var(--ink-2)]">
                              <MathText text={activeAnswer.explanation} />
                            </div>
                          </div>
                        )}
                      </article>
                    </div>
                  </>
                )}
              </section>

              {/* COLUMN 3: Scoring Rubric & Quick Score Adjustment */}
              <aside className="tw-review-col tw-review-col--rubric" aria-label="评分标准与快速调分">
                <div className="tw-review-col__head">
                  <span className="tw-review-col__title">
                    <span>采分与核分</span>
                  </span>
                  {activeAnswer &&
                    (activeIsShort ? (
                      <span
                        className={
                          'tw-status ' + (activeReviewed ? 'tw-status--published' : 'tw-status--pending')
                        }
                      >
                        <span className="tw-status__dot" />
                        {activeReviewed ? '已复核' : '待复核'}
                      </span>
                    ) : (
                      <span className="badge">自动判分</span>
                    ))}
                </div>

                {detailReq.error ? (
                  <div className="p-5 text-caption muted text-center">答卷详情加载失败，请在中栏点击重试</div>
                ) : switchingPaper ? (
                  <Loading />
                ) : !activeAnswer ? (
                  <div className="p-5 text-caption muted text-center">选择答卷后可在此核对采分点并调分</div>
                ) : (
                  <>
                    <div className="tw-review-col__scroll" data-scroll-area="true">
                      <div className="tw-rubric-body">
                        {/* AI Grading & Feedback Record */}
                        <div className="tw-callout">
                          <div className="flex items-center justify-between gap-2 text-caption font-semibold text-[var(--ink)]">
                            <span>AI 批改与复核记录</span>
                            <span className="font-mono text-caption muted">
                              {activeWaitingAi || activeAnswer.is_correct === null
                                ? 'AI 待评'
                                : `AI 评 ${activeAnswer.ai_score} 分`}
                            </span>
                          </div>
                          <div className="text-caption leading-6 whitespace-pre-wrap text-[var(--ink-2)]">
                            <MathText text={displayFeedback || '暂无 AI 评语，请直接对照采分点人工核分。'} />
                          </div>
                        </div>

                        {/* Interactive Rubric Checklist */}
                        {!!activeAnswer.rubric.length && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-caption font-semibold text-[var(--ink)]">
                                采分步骤（点选自动累加）
                              </span>
                              <div className="flex items-center gap-2 text-caption">
                                <button
                                  type="button"
                                  className="teacher-action text-caption"
                                  onClick={() => {
                                    setCheckedSteps(activeAnswer.rubric.map((_, i) => i))
                                    setScoreInput(String(activeAnswer.max_score))
                                  }}
                                >
                                  全达成
                                </button>
                                <button
                                  type="button"
                                  className="teacher-action text-caption"
                                  onClick={() => {
                                    setCheckedSteps([])
                                    setScoreInput('0')
                                  }}
                                >
                                  归零
                                </button>
                              </div>
                            </div>
                            <div className="space-y-1.5">
                              {activeAnswer.rubric.map((step, idx) => {
                                const checked = checkedSteps.includes(idx)
                                return (
                                  <button
                                    key={idx}
                                    type="button"
                                    className="tw-rubric-step"
                                    data-checked={checked ? 'true' : undefined}
                                    onClick={() => toggleRubricStep(idx)}
                                  >
                                    <span className="tw-rubric-step__check" aria-hidden="true">
                                      <Check size={12} strokeWidth={2.6} />
                                    </span>
                                    <span className="flex-1 min-w-0 text-caption leading-5 text-[var(--ink)]">
                                      <MathText text={step.step} />
                                    </span>
                                    <span className="font-mono text-caption font-semibold text-[var(--emerald)] shrink-0">
                                      +{step.points}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )}

                        {/* Score Override Form (Always open for Short; opt-in toggle for MCQ) */}
                        {activeIsShort || allowMcqOverride ? (
                          <form
                            id="tw-review-override-form"
                            className="space-y-3 pt-2 border-t border-[var(--line)]"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void submitOverride(false)
                            }}
                          >
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="teacher-field__label">
                                  快速核分（满分 {activeAnswer.max_score}）
                                </span>
                                <span className="font-mono text-caption text-[var(--indigo)]">
                                  {scoreInput.trim() !== '' ? `当前 ${scoreInput.trim()} 分` : '请填写分数'}
                                </span>
                              </div>
                              <div className="tw-score-presets">
                                {presets.map((val) => {
                                  const isMatch = scoreInput.trim() !== '' && Number(scoreInput.trim()) === val
                                  return (
                                    <button
                                      key={val}
                                      type="button"
                                      className="tw-preset-chip"
                                      data-active={isMatch ? 'true' : undefined}
                                      onClick={() => setScoreInput(String(val))}
                                    >
                                      {val === activeAnswer.max_score ? `满分 ${val}` : `${val} 分`}
                                    </button>
                                  )
                                })}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <TactileButton
                                  variant="outline"
                                  size="sm"
                                  aria-label="减 0.5 分"
                                  onClick={() => nudgeScore(-0.5)}
                                >
                                  <Minus size={14} />
                                </TactileButton>
                                <input
                                  ref={scoreFieldRef}
                                  className="field flex-1 text-center font-mono font-semibold !min-h-[34px] !py-1"
                                  type="number"
                                  aria-label="复核分数"
                                  required
                                  min={0}
                                  max={activeAnswer.max_score}
                                  step={0.1}
                                  value={scoreInput}
                                  onChange={(e) => setScoreInput(e.target.value)}
                                />
                                <TactileButton
                                  variant="outline"
                                  size="sm"
                                  aria-label="加 0.5 分"
                                  onClick={() => nudgeScore(0.5)}
                                >
                                  <Plus size={14} />
                                </TactileButton>
                              </div>
                            </div>

                            <Field label="教师评语（可选）">
                              <textarea
                                className="field text-[13px]"
                                rows={2}
                                maxLength={1000}
                                placeholder="补充点评或调分依据，Ctrl+Enter 保存并看下一份…"
                                value={comment}
                                onChange={(e) => setComment(e.target.value)}
                              />
                            </Field>

                            <div className="flex flex-wrap gap-1.5">
                              {QUICK_COMMENTS.map((snippet) => (
                                <button
                                  key={snippet}
                                  type="button"
                                  className="tw-preset-chip !font-sans"
                                  onClick={() =>
                                    setComment((prev) =>
                                      prev.trim() ? `${prev.trim()}；${snippet}` : snippet,
                                    )
                                  }
                                >
                                  + {snippet}
                                </button>
                              ))}
                            </div>

                            {saveError && <ErrorNotice error={saveError} />}
                          </form>
                        ) : (
                          <div className="space-y-3 pt-2 border-t border-[var(--line)]">
                            <p className="text-caption muted leading-6">
                              该题为客观选择题，系统已自动比对标准答案判分。如需特殊改分可手动开启调分面板。
                            </p>
                            <TactileButton
                              variant="outline"
                              size="xs"
                              iconLeft={<SlidersHorizontal size={13} />}
                              onClick={() => setAllowMcqOverride(true)}
                            >
                              手动调整本题得分
                            </TactileButton>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Sticky Footer Actions */}
                    <div className="tw-review-footer">
                      {activeIsShort || allowMcqOverride ? (
                        <div className="grid grid-cols-[auto_1fr] gap-2">
                          <TactileButton
                            type="submit"
                            form="tw-review-override-form"
                            variant="outline"
                            size="sm"
                            loading={saving}
                            iconLeft={<Check size={14} />}
                          >
                            {activeReviewed ? '更新' : '仅保存'}
                          </TactileButton>
                          <TactileButton
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={saving}
                            iconRight={<ArrowRight size={14} />}
                            onClick={() => void submitOverride(true)}
                          >
                            保存并看下一份
                          </TactileButton>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <TactileButton
                            variant="outline"
                            size="sm"
                            disabled={activeQIndex >= (paper?.answers.length ?? 1) - 1}
                            onClick={() =>
                              setActiveQIndex((i) =>
                                Math.min((paper?.answers.length ?? 1) - 1, i + 1),
                              )
                            }
                          >
                            查看下一题
                          </TactileButton>
                          <TactileButton
                            variant="primary"
                            size="sm"
                            disabled={!hasNextSub}
                            iconRight={<ArrowRight size={14} />}
                            onClick={goNextSub}
                          >
                            下一份答卷
                          </TactileButton>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </aside>
            </div>
          )}
        </>
      )}
    </div>
  )
}
