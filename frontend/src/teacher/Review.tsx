import { feedbackText, gradeLabel, gradeState, markState } from '../grading'
import { FolioFigure } from '../design/FolioFigure'
import { nextUnreviewedShort } from './reviewQueue'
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
  Users,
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
  submission_status: string
  new_total_score: number
  max_score: number
}

interface RosterStudent {
  student_id: string
  student_name: string
  student_province: string
  grade: string
}

interface ClassroomRoster {
  classroom_id: number
  classroom_name: string
  invite_code: string
  total_students: number
  submitted_count: number
  unsubmitted_count: number
  unsubmitted_students: RosterStudent[]
}

interface QuizRosterOut {
  quiz_id: number
  total_students: number
  submitted_count: number
  unsubmitted_count: number
  unsubmitted_students: RosterStudent[]
  classrooms: ClassroomRoster[]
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
  const { notify, provinces, navigate } = useWorkspace()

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
      (await api.get<QuizSummaryOut[]>('/api/quizzes')).data.filter(
        (q) => q.status === 'published' || (q.submission_count ?? 0) > 0,
      ),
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
        label: plainMathLabel(q.title) + (q.status === 'published' ? '' : '（已撤回）'),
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

  const rosterReq = useLoad(
    async () =>
      selectedQuiz
        ? (await api.get<QuizRosterOut>('/api/submissions/quiz/' + selectedQuiz.id + '/roster')).data
        : null,
    [selectedQuiz?.id],
  )
  const [selectedRosterClassId, setSelectedRosterClassId] = useState<number | 'all'>('all')

  const activeRosterView = useMemo(() => {
    const r = rosterReq.data
    if (!r || r.total_students === 0) return null
    if (selectedRosterClassId === 'all') {
      return {
        label: '全部班级',
        submitted: r.submitted_count,
        total: r.total_students,
        unsubmitted: r.unsubmitted_students,
      }
    }
    const cls = r.classrooms.find((c) => c.classroom_id === selectedRosterClassId)
    if (!cls) {
      return {
        label: '全部班级',
        submitted: r.submitted_count,
        total: r.total_students,
        unsubmitted: r.unsubmitted_students,
      }
    }
    return {
      label: cls.classroom_name,
      submitted: cls.submitted_count,
      total: cls.total_students,
      unsubmitted: cls.unsubmitted_students,
    }
  }, [rosterReq.data, selectedRosterClassId])

  useEffect(() => {
    if (submissionsReq.data) {
      setSubmissions(submissionsReq.data)
    }
  }, [submissionsReq.data])

  const counts = useMemo(() => {
    let pending = 0
    let graded = 0
    for (const s of submissions) {
      if (gradeState(s.status) !== 'graded') pending += 1
      else graded += 1
    }
    return { all: submissions.length, pending, graded }
  }, [submissions])

  const filteredSubmissions = useMemo(() => {
    const q = studentQuery.trim().toLowerCase()
    return submissions.filter((s) => {
      if (queueFilter === 'pending' && gradeState(s.status) === 'graded') return false
      if (queueFilter === 'graded' && gradeState(s.status) !== 'graded') return false
      if (q) {
        const hay = `${s.student_name} ${s.student_id} ${provinceName(s.student_province)}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [submissions, queueFilter, studentQuery, provinceName])

  const paramSubId = Number(params.get('submission'))
  const activeSubId = useMemo(() => {
    if (!submissionsReq.data) return 0
    if (!filteredSubmissions.length) return 0
    if (paramSubId > 0 && filteredSubmissions.some((s) => s.submission_id === paramSubId)) {
      return paramSubId
    }
    return filteredSubmissions[0].submission_id
  }, [paramSubId, submissionsReq.data, filteredSubmissions])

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
  const nextShort = nextUnreviewedShort(paper?.answers ?? [], activeQIndex)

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
    setScoreInput(activeAnswer.is_correct == null ? '' : String(activeAnswer.score))
    setComment('')
    setCheckedSteps([])
    setAllowMcqOverride(false)
    setSaveError('')
  }, [activeAnswer?.answer_id, activeAnswer?.score, activeAnswer?.is_correct])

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
    async (advanceNext: boolean | 'question') => {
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
                  status: data.submission_status,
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
                  status: data.submission_status,
                  accuracy_pct: newPct,
                  answers: prev.answers.map((a) =>
                    a.answer_id === data.answer_id
                      ? {
                          ...a,
                          score: data.teacher_override_score,
                          teacher_override_score: data.teacher_override_score,
                          is_correct: data.teacher_override_score >= a.max_score * 0.6,
                          ai_feedback: [
                            feedbackText(a.ai_feedback),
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

        notify(gradeState(data.submission_status) !== 'graded'
          ? '本题已复核，仍有题目待批改'
          : `已复核，总分更新为 ${data.new_total_score} / ${data.max_score} 分`)

        if (advanceNext === 'question' && stillSameAnswer) {
          if (nextShort >= 0) setActiveQIndex(nextShort)
        } else if (advanceNext === true && stillSameAnswer) {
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
      nextShort,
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
      if (!target?.closest('.tw-review-shell')) return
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
  const displayFeedback = feedbackText(activeAnswer?.ai_feedback ?? '')
  const final = paper && gradeState(paper.status, paper.answers) === 'graded'

  const presets = useMemo(
    () => (activeAnswer ? buildPresets(activeAnswer.max_score) : []),
    [activeAnswer],
  )

  return (
    <div className="tw-page tw-folio tw-marking">
      <header className="tw-masthead">
        <FolioFigure instrument="lens" />
        <div className="tw-masthead__copy">
          <div className="tw-masthead__kicker">
            <span className="orrery-section-num">批阅工作台</span>
          </div>
          <h1 className="tw-masthead__title">答卷复核</h1>
          <p className="tw-masthead__desc">
            选择答卷，对照原题和采分点复核。自动批改失败的答卷也在待处理队列中。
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
                rosterReq.reload()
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
          <Empty motif="lens" title="还没有可复核的试卷" description="请先在试卷工坊创建并发布试卷，学生提交后即可在此批阅。" />
          <div className="text-center"><button type="button" className="tw-text-link"
            onClick={() => navigate('/teacher/studio')}>前往试卷工坊 →</button></div>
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
                  ariaLabel="选择可复核试卷"
                  value={String(selectedQuiz.id)}
                  onChange={(nextId) => {
                    if (nextId === String(selectedQuiz.id)) return
                    setSubmissions([])
                    setStudentQuery('')
                    setQueueFilter('all')
                    setSelectedRosterClassId('all')
                    setParams({ quiz: nextId }, { replace: true })
                  }}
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
                  { value: 'pending', label: '待处理', badge: counts.pending },
                  { value: 'graded', label: '已完成', badge: counts.graded },
                ]}
              />
            </div>
          </div>

          {activeRosterView && rosterReq.data && (
            <section className="tw-panel px-4 py-3 flex flex-col gap-2" aria-label="班级提交进度与未交名单">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px]">
                  <Users size={14} className="text-[var(--indigo)] shrink-0" />
                  <strong className="font-medium text-[var(--ink)]">班级提交进度</strong>
                  <span className="orrery-tabular text-caption muted">
                    {activeRosterView.label}：已交 {activeRosterView.submitted}/{activeRosterView.total}
                    {activeRosterView.unsubmitted.length > 0
                      ? ` · 未交 ${activeRosterView.unsubmitted.length} 人`
                      : ' · 全员已交'}
                  </span>
                </div>
                {rosterReq.data.classrooms.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className={'chip text-caption' + (selectedRosterClassId === 'all' ? ' border-[var(--indigo)] text-[var(--indigo)]' : '')}
                      onClick={() => setSelectedRosterClassId('all')}
                    >
                      全部班级
                    </button>
                    {rosterReq.data.classrooms.map((c) => (
                      <button
                        key={c.classroom_id}
                        type="button"
                        className={'chip text-caption' + (selectedRosterClassId === c.classroom_id ? ' border-[var(--indigo)] text-[var(--indigo)]' : '')}
                        onClick={() => setSelectedRosterClassId(c.classroom_id)}
                      >
                        {c.classroom_name} ({c.submitted_count}/{c.total_students})
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {activeRosterView.unsubmitted.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-caption">
                  <span className="text-[var(--crimson)] font-medium shrink-0">未交名单：</span>
                  {activeRosterView.unsubmitted.map((stu) => (
                    <span
                      key={stu.student_id}
                      className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 text-[var(--ink-2)]"
                    >
                      {stu.student_name}
                    </span>
                  ))}
                </div>
              )}
            </section>
          )}

          {submissionsReq.error ? (
            <ErrorNotice error={submissionsReq.error} retry={submissionsReq.reload} />
          ) : submissionsReq.loading && !submissionsReq.data ? (
            <Loading />
          ) : !submissions.length ? (
            <section className="tw-panel tw-panel--padded">
              <Empty
                title="这份试卷还没有学生提交答卷"
                description="学生提交作答后，答卷会自动汇入待阅队列供逐题核分。"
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
                    <div className="p-4 text-center text-caption muted">当前筛选条件下无匹配答卷
                      <button type="button" className="tw-text-link" onClick={() => {
                        setQueueFilter('all')
                        setStudentQuery('')
                      }}>清除筛选</button>
                    </div>
                  ) : (
                    filteredSubmissions.map((s) => {
                      const active = s.submission_id === activeSubId
                      const isPending = gradeState(s.status) !== 'graded'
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
                              {isPending && '暂计 '}{s.total_score}
                              <span className="font-normal muted text-caption"> / {s.max_score}</span>
                            </div>
                            <div
                              className="text-caption"
                              style={{ color: isPending ? 'var(--vermilion-text)' : 'var(--muted)' }}
                            >
                              {isPending ? gradeLabel(s.status) : `${s.accuracy_pct}%`}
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
                    <Empty title="请选择一份答卷" />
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
                            {!final && '暂计 '}<NumberTicker value={paper.total_score} />
                          </strong>
                          <span className="muted"> / {paper.max_score}</span>
                          {final && <span className="ml-1.5 badge blue">{paper.accuracy_pct}%</span>}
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
                    <div className="tw-qnav">
                      <div role="tablist" className="flex min-w-0 flex-wrap gap-1.5" aria-label="题号切换">
                        {paper.answers.map((ans, idx) => {
                          const isCur = idx === activeQIndex
                          const mark = markState(ans)
                          const result = { full: '满分', partial: '部分得分', wrong: '未得分', unmarked: '待复核' }[mark]
                          const symbol = { full: '✓', partial: '部分', wrong: '×', unmarked: '…' }[mark]
                          return (
                            <button
                              key={ans.answer_id}
                              type="button"
                              role="tab"
                              aria-selected={isCur}
                              tabIndex={isCur ? 0 : -1}
                              aria-label={'第 ' + (idx + 1) + ' 题，' + (ans.q_type === 'short' ? '简答题' : '选择题')
                                + (ans.teacher_override_score != null ? '，已复核' : '') + '，' + result}
                              aria-controls="review-question-panel"
                              id={'review-tab-' + ans.answer_id}
                              onKeyDown={event => {
                                const count = paper.answers.length
                                const next = { ArrowLeft: (idx + count - 1) % count, ArrowRight: (idx + 1) % count,
                                  Home: 0, End: count - 1 }[event.key]
                                if (next === undefined) return
                                event.preventDefault()
                                setActiveQIndex(next)
                                document.getElementById('review-tab-' + paper.answers[next].answer_id)?.focus()
                              }}
                              data-active={isCur ? 'true' : undefined}
                              className="tw-qnav__pill"
                              onClick={() => setActiveQIndex(idx)}
                            >
                              <span aria-hidden="true">{symbol}</span>
                              <span>{idx + 1}</span>
                              {mark === 'unmarked' ? <span className="text-caption">待复核</span> : ans.q_type === 'short' && (
                                <span className="text-caption opacity-80">简</span>
                              )}
                            </button>
                          )
                        })}
                      </div>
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
                      <article className="tw-paper-body" id="review-question-panel" role="tabpanel" aria-labelledby={"review-tab-" + activeAnswer.answer_id}>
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
                            {activeAnswer.is_correct == null ? '—' : activeAnswer.score} / {activeAnswer.max_score} 分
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
                  <div className="p-5 text-caption muted text-center">答卷详情加载失败，请在原题区域重试</div>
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
                          <div className="flex flex-wrap items-center justify-between gap-2 text-caption font-semibold text-[var(--ink)]">
                            <span>批改与复核记录</span>
                            <span className="font-mono text-caption muted">
                              {activeReviewed ? '教师已复核 · ' + activeAnswer.teacher_override_score + ' 分'
                                : activeAnswer.is_correct == null
                                  ? (paper?.status === 'grading_failed' ? '自动批改失败，待复核' : '待批改')
                                  : 'AI 评 ' + activeAnswer.ai_score + ' 分'}
                            </span>
                          </div>
                          <div className="text-caption leading-6 whitespace-pre-wrap text-[var(--ink-2)]">
                            <MathText text={displayFeedback || (activeReviewed ? '教师未填写评语。' : '暂无评语，请对照采分点人工核分。')} />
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
                      {(activeIsShort || allowMcqOverride) && nextShort >= 0 && (
                        <TactileButton type="button" variant="outline" size="sm" className="w-full"
                          loading={saving} onClick={() => void submitOverride('question')}>
                          保存并复核本卷第 {nextShort + 1} 题
                        </TactileButton>
                      )}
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
