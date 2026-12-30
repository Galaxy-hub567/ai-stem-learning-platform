import { isAxiosError } from 'axios'
import { feedbackText, gradeLabel, gradeState, isPerfect, markState } from '../grading'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Flag,
  History,
  PencilRuler,
  RotateCcw,
  Search,
  MessageCircle,
  Timer,
  X,
} from 'lucide-react'
import { api, canonicalServerKey, errorMessage, getActiveBaseUrl } from '../api'
import { askCopilot } from '../CopilotDrawer'
import {
  confirmAction,
  FolioTabs,
  SearchCombobox,
  SegmentedControl,
  SelectField,
  TactileButton,
  type FolioTabItem,
  type SearchComboboxOption,
  type SelectFieldOption,
} from '../design'
import { TutorTrigger } from '../TutorPanel'
import type { ProvinceOut, QuizSummaryOut } from '../types'
import { Empty, ErrorNotice, Loading, MathText, TaskProgress, useLoad, useWorkspace } from '../ui'
import {
  ChoiceList,
  dateLabel,
  Explanation,
  levels,
  ShortAnswer,
  subjects,
  useInitialSubject,
  type Question,
} from './Practice'
import Scratchpad from './Scratchpad'
import {
  draftKey, examOwner, examSubmission, newDraft, questionChanges, readDrafts, saveDraft,
  type ExamDraft, type ExamMode, type StudentQuiz,
} from './examDraft'
import './examFolio.css'

export type { StudentQuiz } from './examDraft'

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

const KNOWN_REGIONS = ['新课标 I 卷', '新课标 II 卷', '自主命题'] as const

const SUBJECT_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '', label: '全部学科' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

const GRADE_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '', label: '全部年级' },
  { value: '高一', label: '高一' },
  { value: '高二', label: '高二' },
  { value: '高三', label: '高三' },
]

const TIMER_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '0', label: '累计用时' },
  ...[15, 30, 45, 60, 90, 120].map((n) => ({ value: String(n), label: `${n} 分钟倒计时` })),
]

const SUBJECT_DOT: Record<string, string> = {
  math: 'var(--indigo)',
  physics: 'var(--emerald)',
  chemistry: 'var(--brass)',
}

function buildProvinceOptions(
  provinces: ProvinceOut[],
  allValue: string,
  allLabel = '全部考区',
): SearchComboboxOption[] {
  const nonAll = provinces.filter((p) => p.code !== 'ALL')
  const matched = new Set<string>()
  const options: SearchComboboxOption[] = [
    {
      value: allValue,
      label: allLabel,
      hint: '不限省份与卷型',
      keywords: ['全国', '全部', 'all', '通用'],
    },
  ]

  for (const region of KNOWN_REGIONS) {
    const groupItems = nonAll.filter((p) => p.exam_region === region)
    for (const p of groupItems) {
      matched.add(p.code)
      options.push({
        value: p.code,
        label: p.name,
        group: region,
        hint: p.exam_mode || undefined,
        keywords: [p.code, region, p.exam_mode, p.textbook_version].filter(Boolean),
      })
    }
  }

  for (const p of nonAll) {
    if (!matched.has(p.code)) {
      options.push({
        value: p.code,
        label: p.name,
        group: '其他考区',
        hint: p.exam_mode || undefined,
        keywords: [p.code, p.exam_mode, p.textbook_version].filter(Boolean),
      })
    }
  }

  return options
}

function estimateMinutes(questionCount: number): number {
  if (questionCount <= 0) return 0
  return Math.max(10, Math.round((questionCount * 3.5) / 5) * 5)
}

export default function Exams() {
  const { quizId, submissionId } = useParams()
  const [params] = useSearchParams()
  const { user } = useWorkspace()
  const owner = examOwner(canonicalServerKey(getActiveBaseUrl()), user.id)
  const mode = params.get('mode') === 'remediation' ? 'remediation' : 'exam'
  const qid = quizId ? Number(quizId) : NaN
  const sid = submissionId ? Number(submissionId) : NaN
  if (Number.isInteger(qid) && qid > 0) {
    return <TakeExam key={owner + qid + mode} quizId={qid} mode={mode} owner={owner} />
  }
  if (Number.isInteger(sid) && sid > 0) return <Review key={sid} id={sid} />
  return <Library owner={owner} />
}

type LibraryTab = 'catalog' | 'history'

function Library({ owner }: { owner: string }) {
  const { provinces, navigate } = useWorkspace()
  const drafts = useMemo(() => {
    const links = new Map<string, string>()
    for (const d of readDrafts(owner)) {
      const url = '/exams/take/' + d.quizId + (d.mode === 'remediation' ? '?mode=remediation' : '')
      if (!links.has(url)) links.set(url, d.title + (d.mode === 'remediation' ? '（巩固）' : ''))
    }
    return Array.from(links)
  }, [owner])
  const [params, setParams] = useSearchParams()
  const tab: LibraryTab = params.get('tab') === 'history' ? 'history' : 'catalog'
  const [historySearch, setHistorySearch] = useState('')
  const [historyFilter, setHistoryFilter] = useState('all')
  function setTab(value: LibraryTab) {
    const next = new URLSearchParams(params)
    if (value === 'history') next.set('tab', value)
    else next.delete('tab')
    setParams(next, { replace: true })
  }
  const [subject, setSubject] = useState(useInitialSubject())
  const [province, setProvince] = useState(() => {
    const p = params.get('province') || ''
    return p === 'ALL' ? '' : p
  })
  const [grade, setGrade] = useState('')
  const [search, setSearch] = useState('')
  const hasFilters = Boolean(subject || province || grade || search.trim())

  const quizzes = useLoad(
    async () =>
      (
        await api.get<QuizSummaryOut[]>('/api/quizzes', {
          params: { subject: subject || undefined, province_code: province || undefined },
        })
      ).data,
    [subject, province],
  )
  const history = useLoad(async () => (await api.get<Submission[]>('/api/submissions/my')).data, [])

  const provinceOptions = useMemo(() => buildProvinceOptions(provinces, '', '全部考区'), [provinces])

  const visibleQuizzes = useMemo(() => {
    const qLower = search.trim().toLowerCase()
    return (quizzes.data ?? []).filter((q) => {
      if (grade && q.grade_hint && q.grade_hint !== '高一至高三' && !q.grade_hint.includes('全')) {
        if (!q.grade_hint.includes(grade)) return false
      }
      if (qLower) {
        const hay = [q.title, q.source_origin ?? '', q.grade_hint ?? '', subjects[q.subject] ?? '']
          .join(' ')
          .toLowerCase()
        if (!hay.includes(qLower)) return false
      }
      return true
    })
  }, [grade, quizzes.data, search])

  const attempts = history.data ?? []
  const historyQuery = historySearch.trim().toLowerCase()
  const records = attempts.filter(row =>
    (historyFilter === 'all' || gradeState(row.status) === historyFilter) &&
    (!historyQuery || [row.quiz_title, subjects[row.subject], '#' + row.submission_id, dateLabel(row.submitted_at)]
      .join(' ').toLowerCase().includes(historyQuery)))

  const hasActiveFilter = Boolean(subject || grade || province || search.trim())

  const tabItems: ReadonlyArray<FolioTabItem<LibraryTab>> = useMemo(
    () => [
      {
        id: 'catalog',
        label: '试卷目录',
        badge: quizzes.data ? visibleQuizzes.length : undefined,
      },
      {
        id: 'history',
        label: '历史测验记录',
        icon: <History size={14} />,
        badge: history.data ? attempts.length : undefined,
      },
    ],
    [attempts.length, history.data, quizzes.data, visibleQuizzes.length],
  )

  const provinceName = useCallback(
    (code: string) => {
      if (!code || code === 'ALL') return '全国通用'
      const found = provinces.find((p) => p.code === code)
      return found ? found.name.split(/[（(]/)[0] : code
    },
    [provinces],
  )

  function clearFilters() {
    setSubject('')
    setGrade('')
    setProvince('')
    setSearch('')
  }

  return (
    <div className="exam-library mx-auto max-w-6xl space-y-6 pb-14">
      {/* Style C Editorial Masthead */}
      <header className="space-y-4 border-b border-[var(--line)] pb-5 pt-1">
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/explore"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--indigo)]"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            探索
          </Link>
        </div>

        <div className="max-w-2xl space-y-1.5">
          <h1
            className="m-0 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] sm:text-[30px]"
            style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
          >
            专题测验
          </h1>
          <p className="m-0 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
            按学科、年级和考区找试卷，在历史记录里查看批改和解析。
          </p>
        </div>
      </header>

      {tab === 'catalog' && drafts.length > 0 && (
        <details className="exam-draft-index">
          <summary>本标签页的作答草稿（{drafts.length}）</summary>
          {drafts.map(([url, title]) => (
            <Link key={url} to={url}><MathText text={title} /></Link>
          ))}
        </details>
      )}

      {/* Primary Workspace Switcher + Filters */}
      <div className="flex flex-col gap-3.5 md:flex-row md:items-center md:justify-between">
        <FolioTabs
          items={tabItems}
          value={tab}
          onChange={setTab}
          variant="underline"
          accent="vermilion"
          size="md"
          ariaLabel="测验视图切换"
        />

        {tab === 'catalog' && (
          <div className="exam-filters flex flex-wrap items-center gap-2">
            <div className="w-[106px] shrink-0">
              <SelectField
                value={subject}
                onChange={setSubject}
                options={SUBJECT_OPTIONS}
                ariaLabel="学科筛选"
                size="sm"
              />
            </div>
            <div className="w-[102px] shrink-0">
              <SelectField
                value={grade}
                onChange={setGrade}
                options={GRADE_OPTIONS}
                ariaLabel="年级筛选"
                size="sm"
              />
            </div>
            <div className="w-[138px] shrink-0">
              <SearchCombobox
                value={province}
                onChange={setProvince}
                options={provinceOptions}
                ariaLabel="考区筛选"
                placeholder="全部考区"
                searchPlaceholder="搜索省份或卷型…"
                emptyText="未找到对应考区"
                size="sm"
              />
            </div>
            <div className="relative min-w-[150px] flex-1 lg:w-[172px] lg:flex-none">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="搜索试卷名称"
                placeholder="检索试卷或专题…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] pl-8 pr-7 text-[13px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--indigo)] focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  aria-label="清除关键词"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            {hasActiveFilter && (
              <TactileButton
                variant="ghost"
                size="xs"
                iconLeft={<RotateCcw size={13} />}
                onClick={clearFilters}
              >
                重置
              </TactileButton>
            )}
          </div>
        )}
      </div>

      {tab === 'catalog' ? (
        <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-[minmax(0,1fr)_316px]">
          {/* Left: Compact Editorial Ledger */}
          <section aria-label="试卷目录" className="exam-catalog min-w-0">
            <div className="mb-2.5 flex items-baseline justify-between gap-2">
              <h2
                className="m-0 text-[15px] font-semibold text-[var(--ink)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                可选试卷清单
              </h2>
              {quizzes.data && (
                <span className="orrery-tabular text-caption text-[var(--muted)]">
                  显示 {visibleQuizzes.length} 套
                </span>
              )}
            </div>

            {quizzes.error ? (
              <ErrorNotice error={quizzes.error} retry={quizzes.reload} />
            ) : quizzes.loading && !quizzes.data ? (
              <Loading />
            ) : !visibleQuizzes.length ? (
              <div className="border-y border-[var(--line)] py-6">
                <Empty
                  motif="ruler" title={hasFilters ? '没有匹配的试卷' : '还没有测验'}
                  description={hasFilters ? '换个关键词，或放宽筛选条件。' : '老师发布试卷后，你就可以在这里作答。'}
                />
              </div>
            ) : (
              <div className="divide-y divide-[var(--line)] border-y border-[var(--line)]">
                {visibleQuizzes.map((q, index) => {
                  const estMin = estimateMinutes(q.question_count)
                  const dotColor = SUBJECT_DOT[q.subject] ?? 'var(--muted)'
                  return (
                    <article
                      key={q.id}
                      className="group flex flex-col gap-3 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between sm:gap-5 hover:bg-[var(--indigo-wash)]/70 sm:px-2.5 sm:-mx-2.5 sm:rounded-[var(--radius-sm)]"
                    >
                      <span className="exam-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start gap-2.5">
                          <span
                            className="mt-[8px] h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: dotColor }}
                            aria-hidden="true"
                          />
                          <h3 className="m-0 min-w-0 flex-1 text-[15px] font-medium leading-snug text-[var(--ink)]">
                            <MathText text={q.title} />
                          </h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-[18px] text-caption text-[var(--muted)]">
                          <span className="font-medium text-[var(--ink-2)]">
                            {subjects[q.subject] ?? q.subject}
                          </span>
                          {q.grade_hint && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{q.grade_hint}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{provinceName(q.province_code)}</span>
                          {q.source_origin && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--surface-2)]/70 px-1.5 py-0.5 text-caption text-[var(--ink-2)]">
                                {q.source_origin}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 pl-[18px] sm:justify-end sm:pl-0">
                        <div className="orrery-tabular text-right text-caption text-[var(--muted)]">
                          <span className="font-medium text-[var(--ink-2)]">
                            {q.question_count} 题
                          </span>
                          {estMin > 0 && <span className="ml-2">约 {estMin} 分钟</span>}
                        </div>
                        <TactileButton
                          variant="outline"
                          size="sm"
                          disabled={!q.question_count}
                          iconRight={<ArrowRight size={14} />}
                          onClick={() => navigate('/exams/take/' + q.id)}
                        >
                          开始作答
                        </TactileButton>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          {/* Right: Compact Recent History Rail (Desktop Always-Visible) */}
          <aside
            aria-label="最近测验记录"
            className="min-w-0 xl:sticky xl:top-6 xl:border-l xl:border-[var(--line)] xl:pl-7"
          >
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2
                className="m-0 flex items-center gap-1.5 text-[15px] font-semibold text-[var(--ink)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                <History size={15} className="text-[var(--muted)]" aria-hidden="true" />
                最近测验记录
              </h2>
              {attempts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTab('history')}
                  className="inline-flex items-center gap-0.5 text-caption font-medium text-[var(--indigo)] hover:text-[var(--vermilion)]"
                >
                  全部 {attempts.length} 条
                  <ChevronRight size={13} />
                </button>
              )}
            </div>

            {history.error ? (
              <ErrorNotice error={history.error} retry={history.reload} />
            ) : history.loading && !history.data ? (
              <Loading />
            ) : !attempts.length ? (
              <div className="orrery-marginalia py-1">
                交卷后，可以在这里查看得分、错题和解析。
              </div>
            ) : (
              <div
                className="divide-y divide-[var(--line)] border-t border-[var(--line)] max-h-[calc(100dvh-220px)] overflow-y-auto"
                data-scroll-area="true"
              >
                {attempts.slice(0, 8).map((row) => (
                  <button
                    key={row.submission_id}
                    type="button"
                    onClick={() => navigate('/exams/review/' + row.submission_id)}
                    className="group flex w-full items-start justify-between gap-3 py-3 text-left transition-colors hover:bg-[var(--indigo-wash)]/70 px-1.5 -mx-1.5 rounded-[var(--radius-xs)]"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="line-clamp-2 text-[13.5px] font-medium leading-snug text-[var(--ink)] group-hover:text-[var(--indigo)]">
                        <MathText text={row.quiz_title} />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-caption text-[var(--muted)]">
                        <span>{row.mode === 'remediation' ? '错题巩固' : subjects[row.subject]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="orrery-tabular">{dateLabel(row.submitted_at)}</span>
                        <span className="orrery-tabular">答卷 #{row.submission_id}</span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right orrery-tabular">
                      {gradeState(row.status) !== 'graded' ? (
                        <span className="rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--surface-2)] px-1.5 py-0.5 text-caption text-[var(--muted)]">
                          {gradeLabel(row.status)}
                        </span>
                      ) : (
                        <>
                          <div className="text-[13.5px] font-semibold text-[var(--ink)]">
                            {row.total_score}
                            <span className="font-normal text-[var(--muted)]">/{row.max_score}</span>
                          </div>
                          <div
                            className="text-caption font-medium"
                            style={{
                              color:
                                row.accuracy_pct >= 80
                                  ? 'var(--emerald)'
                                  : row.accuracy_pct < 60
                                    ? 'var(--vermilion)'
                                    : 'var(--muted)',
                            }}
                          >
                            {row.accuracy_pct}%
                          </div>
                        </>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </aside>
        </div>
      ) : (
        /* Full History Tab */
        <section aria-label="全部历史测验记录" className="exam-records min-w-0">
          {!!attempts.length && <div className="exam-history-tools">
            <input className="field" type="search" aria-label="搜索历史测验" placeholder="搜索试卷、学科、答卷号或日期"
              value={historySearch} onChange={e => setHistorySearch(e.target.value)} />
            <SelectField value={historyFilter} onChange={setHistoryFilter} ariaLabel="批改状态" size="sm"
              options={[{value:'all', label:'全部状态'}, {value:'pending', label:'待批改'},
                {value:'failed', label:'批改失败'}, {value:'graded', label:'已批阅'}]} />
            <span role="status">{records.length} 份答卷</span>
            {(historySearch || historyFilter !== 'all') && <button className="link" type="button"
              onClick={() => { setHistorySearch(''); setHistoryFilter('all') }}>清除筛选</button>}
          </div>}
          {history.error ? (
            <ErrorNotice error={history.error} retry={history.reload} />
          ) : history.loading && !history.data ? (
            <Loading />
          ) : !attempts.length ? (
            <div className="border-y border-[var(--line)] py-6">
              <Empty
                title="还没有测验记录"
                description="完成第一份试卷后，可在这里回顾每道题的解析与错因。"
              />
            </div>
          ) : !records.length ? (
            <Empty title="没有符合条件的答卷" description="换个关键词，或清除批改状态筛选。" />
          ) : (
            <div className="divide-y divide-[var(--line)] border-y border-[var(--line)]">
              {records.map((row) => (
                <button
                  key={row.submission_id}
                  type="button"
                  onClick={() => navigate('/exams/review/' + row.submission_id + '?from=history')}
                  className="group flex w-full items-center justify-between gap-4 py-3.5 text-left transition-colors hover:bg-[var(--indigo-wash)]/70 px-2.5 -mx-2.5 rounded-[var(--radius-sm)]"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: SUBJECT_DOT[row.subject] ?? 'var(--muted)' }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[15px] font-medium text-[var(--ink)] group-hover:text-[var(--indigo)]">
                        <MathText text={row.quiz_title} />
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pl-4 text-caption text-[var(--muted)]">
                      <span>{row.mode === 'remediation' ? '错题巩固' : subjects[row.subject]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="orrery-tabular">{dateLabel(row.submitted_at)}</span>
                      <span className="orrery-tabular">答卷 #{row.submission_id}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-4 orrery-tabular">
                    {gradeState(row.status) !== 'graded' ? (
                      <span className="badge">{gradeLabel(row.status)}</span>
                    ) : (
                      <div className="text-right">
                        <div className="text-[15px] font-semibold text-[var(--ink)]">
                          {row.total_score}{' '}
                          <span className="text-caption font-normal text-[var(--muted)]">
                            / {row.max_score}
                          </span>
                        </div>
                        <div
                          className="text-caption font-medium"
                          style={{
                            color:
                              row.accuracy_pct >= 80
                                ? 'var(--emerald)'
                                : row.accuracy_pct < 60
                                  ? 'var(--vermilion)'
                                  : 'var(--muted)',
                          }}
                        >
                          得分率 {row.accuracy_pct}%
                        </div>
                      </div>
                    )}
                    <ChevronRight
                      size={16}
                      className="text-[var(--muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--indigo)]"
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function TakeExam({ quizId, mode, owner }: { quizId: number; mode: ExamMode; owner: string }) {
  const { navigate } = useWorkspace()
  const [saved, setSaved] = useState(() => readDrafts(owner).filter(d => d.quizId === quizId && d.mode === mode))
  const [selected, setSelected] = useState<string>()
  const quiz = useLoad(async () => {
    const { data } = await api.get<StudentQuiz>('/api/quizzes/' + quizId)
    if (data.id !== quizId || typeof data.quiz_version !== 'string' || !data.quiz_version.trim()) {
      throw new Error('无法确认试卷版本，请重新加载后再作答。')
    }
    if (!data.questions.length) throw new Error('这份试卷暂无题目。')
    return data
  }, [quizId])
  const latest = quiz.loading || quiz.error ? undefined : quiz.data
  const restored = saved.find(d => d.version === latest?.quiz_version)
  const initial = useMemo(() => latest && !saved.length ? newDraft(latest, mode) : undefined, [latest, saved, mode])
  const active = saved.find(d => d.attemptId === selected) ?? restored ?? saved[0] ?? initial
  if (quiz.loading && !quiz.data && !selected) return <Loading />
  if (!active) {
    return (
      <div className="stack mx-auto max-w-3xl p-6">
        <TactileButton variant="outline" size="sm" className="self-start"
          iconLeft={<ArrowLeft size={15} />} onClick={() => navigate('/exams')}>
          返回测验目录
        </TactileButton>
        <ErrorNotice error={quiz.error} retry={quiz.reload} />
      </div>
    )
  }

  // Keep the outgoing draft in memory as well, so switching views works with storage disabled.
  function switchDraft(from: ExamDraft, to = from) {
    setSaved(prev => [to, ...(from === to ? [] : [from]),
      ...prev.filter(d => d.version !== from.version && d.version !== to.version)])
    setSelected(to.attemptId)
    window.scrollTo(0, 0)
  }

  return (
    <ExamWorkspace key={active.attemptId} owner={owner} initial={active}
      latest={latest} refreshing={quiz.loading} loadError={quiz.error} reload={quiz.reload}
      previous={saved.filter(d => d.version !== active.version && d.version !== latest?.quiz_version)}
      switchDraft={switchDraft} restored={restored} />
  )
}

function DraftQuestions({ questions, draft }: { questions: Question[]; draft?: ExamDraft }) {
  return questions.map((q, i) => (
    <article key={q.id} className="space-y-3 border-t border-[var(--line)] py-5">
      <div className="exam-draft-actions">
        <strong>第 {i + 1} 题</strong>
        <span className="muted">{q.q_type === 'mcq' ? '单选题' : '简答题'} · {q.max_score} 分</span>
        {draft?.flagged.includes(q.id) && <span className="badge">存疑</span>}
      </div>
      <MathText className="stem block" text={q.stem} />
      {q.q_type === 'mcq' && <ChoiceList options={q.options} value={draft?.answers[q.id]} />}
      {draft && (
        <div className="exam-draft-answer">
          <strong>我的作答</strong>
          <div className="whitespace-pre-wrap">{draft.answers[q.id]?.trim() ? draft.answers[q.id] : '未作答'}</div>
        </div>
      )}
    </article>
  ))
}

type WorkspaceProps = {
  owner: string
  initial: ExamDraft
  latest?: StudentQuiz
  refreshing: boolean
  loadError: string
  reload: () => void
  previous: ExamDraft[]
  switchDraft: (from: ExamDraft, to?: ExamDraft) => void
  restored?: ExamDraft
}

function ExamWorkspace({ owner, initial, latest, refreshing, loadError, reload, previous, switchDraft, restored }: WorkspaceProps) {
  const { user } = useWorkspace()
  const navigate = useNavigate()
  const [scratch, toggleScratch] = useState(false)
  const [draft, setDraft] = useState(initial)
  const key = draftKey(owner, draft)
  const questions = draft.questions
  const total = questions.length
  const readOnly = !!draft.conflict || draft.version !== latest?.quiz_version
  const [comparing, setComparing] = useState(false)
  const { answers, flagged, index, started, minutes } = draft
  const [dialogOpen, setDialogOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [alreadySubmitted, setAlreadySubmitted] = useState(false)
  const [canSave, setCanSave] = useState(true)
  const [elapsed, setElapsed] = useState(() => Math.floor((Date.now() - started) / 1000))
  const [autoNext, setAutoNext] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('orrery:auto-next') !== '0'
    } catch {
      return true
    }
  })
  const autoNextTimer = useRef<number | null>(null)
  const clearAutoNext = useCallback(() => {
    if (autoNextTimer.current !== null) {
      window.clearTimeout(autoNextTimer.current)
      autoNextTimer.current = null
    }
  }, [])
  useEffect(() => clearAutoNext, [clearAutoNext])

  const toggleAutoNext = useCallback(() => {
    setAutoNext((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('orrery:auto-next', next ? '1' : '0')
      } catch {
        /* ignore storage restrictions */
      }
      if (!next) clearAutoNext()
      return next
    })
  }, [clearAutoNext])

  useEffect(() => {
    if (readOnly || alreadySubmitted) return
    const id = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(id)
  }, [started, readOnly, alreadySubmitted])

  useEffect(() => {
    if (!alreadySubmitted) setCanSave(saveDraft(owner, draft))
  }, [owner, draft, alreadySubmitted])

  const q = questions[index]
  const answered = questions.filter((item) => answers[item.id]?.trim()).length
  const marked = flagged.includes(q.id)
  // Start after this question and wrap around so early omissions stay reachable.
  const nextIndex = (matches: (item: Question) => boolean) => {
    for (let step = 1; step < total; step++) {
      const candidate = (index + step) % total
      if (matches(questions[candidate])) return candidate
    }
    return -1
  }
  const nextBlank = nextIndex(item => !answers[item.id]?.trim())
  const nextFlag = nextIndex(item => flagged.includes(item.id))
  const expired = minutes > 0 && elapsed >= minutes * 60
  const seconds = minutes && !expired ? minutes * 60 - elapsed : elapsed
  const duration = [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')

  const setAnswer = useCallback(
    (value: string) => {
      if (busy) return
      clearAutoNext()
      const isFirstMcqAnswer = q.q_type === 'mcq' && !answers[q.id]?.trim() && Boolean(value.trim())
      setDraft((d) => ({ ...d, answers: { ...d.answers, [q.id]: value } }))
      if (autoNext && isFirstMcqAnswer && !marked && index + 1 < total) {
        autoNextTimer.current = window.setTimeout(() => {
          autoNextTimer.current = null
          setDraft((d) => (d.index === index && index + 1 < total ? { ...d, index: index + 1 } : d))
          window.scrollTo(0, 0)
        }, 260)
      }
    },
    [answers, autoNext, busy, clearAutoNext, index, marked, q.id, q.q_type, total],
  )

  const toggleFlag = useCallback(() => {
    if (busy) return
    clearAutoNext()
    setDraft((d) => ({
      ...d,
      flagged: d.flagged.includes(q.id) ? d.flagged.filter((id) => id !== q.id) : [...d.flagged, q.id],
    }))
  }, [busy, clearAutoNext, q.id])

  const [sheetOpen, setSheetOpen] = useState(false)
  const questionRef = useRef<HTMLElement>(null)
  const jump = useCallback(
    (to: number) => {
      if (busy || to < 0 || to >= total) return
      clearAutoNext()
      setDraft((d) => ({ ...d, index: to }))
      setSheetOpen(false)
      questionRef.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    },
    [busy, clearAutoNext, total],
  )

  useEffect(() => {
    if (dialogOpen || busy || readOnly || alreadySubmitted) return
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey)
        return
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(
            'input, textarea, select, dialog, [role="dialog"], [role="alertdialog"], [role="combobox"], [role="listbox"]',
          ))
      )
        return
      if (!(target instanceof HTMLElement) || !questionRef.current?.contains(target) ||
          document.querySelector('[aria-modal="true"]')) return
      const k = event.key
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        jump(index + (k === 'ArrowLeft' ? -1 : 1))
      } else if (k.toUpperCase() === 'F') {
        if (!event.repeat) toggleFlag()
      } else if (q.q_type === 'mcq' && /^[1-4A-D]$/i.test(k)) {
        const option = '1234'.includes(k) ? Number(k) - 1 : 'ABCD'.indexOf(k.toUpperCase())
        if (option < q.options.length) setAnswer('ABCD'[option])
      } else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, dialogOpen, index, jump, q, setAnswer, toggleFlag, readOnly, alreadySubmitted])

  async function submit(replay = false) {
    if (busy || draft.conflict || (readOnly && !replay)) return
    clearAutoNext()
    setBusy(true)
    setError('')
    const body = examSubmission(draft, replay)
    // A refresh can interrupt the request even after the server has committed it.
    const sending = { ...draft, pending: body.answers }
    setCanSave(saveDraft(owner, sending))
    try {
      const { data } = await api.post<Result>('/api/quizzes/' + draft.quizId + '/submit', body)
      try {
        sessionStorage.removeItem(key)
        if (data.grading_task_id) {
          sessionStorage.setItem('grading:' + user.id + ':' + data.submission_id, data.grading_task_id)
        }
      } catch {
        /* The task is also attached to this navigation. */
      }
      navigate('/exams/review/' + data.submission_id, {
        replace: true,
        state: { task: data.grading_task_id, user: user.id },
      })
    } catch (e) {
      const status = isAxiosError(e) ? e.response?.status : undefined
      if (status === 412) {
        const blocked = { ...draft, conflict: errorMessage(e), pending: undefined }
        setCanSave(saveDraft(owner, blocked))
        setDraft(blocked)
        switchDraft(blocked)
        setComparing(false)
        reload()
      } else {
        if (status === 409) {
          // This attempt was already accepted with different answers.
          try { sessionStorage.removeItem(key) } catch { /* Storage is optional. */ }
          setAlreadySubmitted(true)
        } else {
          setDraft(!status || status >= 500 || status === 408 ? sending : { ...draft, pending: undefined })
        }
        setError(errorMessage(e))
      }
      setBusy(false)
    }
  }

  async function requestLeave() {
    if (busy || dialogOpen) return
    clearAutoNext()
    setDialogOpen(true)
    try {
      const accepted = await confirmAction({
        title: '退出当前测验？',
        description: canSave
          ? '已填写的答案暂存在当前标签页，可从测验目录的作答草稿中找回。'
          : '当前浏览器未启用暂存，退出后会丢失已填写的答案。',
        confirmLabel: '退出测验',
        cancelLabel: readOnly ? '返回草稿' : '继续作答',
        tone: canSave ? 'default' : 'danger',
      })
      if (accepted) navigate('/exams')
    } finally {
      setDialogOpen(false)
    }
  }

  async function requestSubmit() {
    if (busy || dialogOpen) return
    clearAutoNext()
    setError('')
    setDialogOpen(true)
    const unanswered = total - answered
    try {
      const accepted = await confirmAction({
        title: '确认交卷评分？',
        description: (
          <div className="space-y-1.5">
            <p className="m-0">
              已答 <strong className="orrery-tabular">{answered}</strong> / {total} 题
              {unanswered > 0 ? `，未答 ${unanswered} 题` : '，全部作答完毕'}
              {flagged.length > 0 ? `，标记存疑 ${flagged.length} 题` : ''}。交卷后将无法再修改答案。
            </p>
            {unanswered > 0 && (
              <p className="m-0 text-[var(--crimson)]">未作答的题目将按空白答案提交。</p>
            )}
          </div>
        ),
        confirmLabel: unanswered ? '仍交卷（' + unanswered + ' 题留空）' : '确认交卷',
        cancelLabel: '继续作答',
        tone: unanswered > 0 ? 'danger' : 'default',
      })
      if (accepted) {
        await submit()
      }
    } finally {
      setDialogOpen(false)
    }
  }

  if (alreadySubmitted) {
    return (
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <Link className="link" to="/exams?tab=history" replace>查看历史答卷</Link>
        <button type="button" className="link" onClick={() => navigate('/exams', { replace: true })}>返回测验中心</button>
      </div>
    )
  }

  const pendingNotice = draft.pending && !draft.conflict && (
    <div className="exam-draft-note" role="status">
      <strong>上次交卷结果尚未确认</strong>
      <p>重试会原样发送上次确认的答案，不含之后的修改。</p>
      <div className="exam-draft-actions">
        <TactileButton variant="outline" size="sm" loading={busy} onClick={() => void submit(true)}>
          重试原交卷
        </TactileButton>
        <Link className="link" to="/exams?tab=history">查看历史答卷</Link>
      </div>
    </div>
  )
  const previousLinks = previous.length > 0 && (
    <div className="exam-draft-actions">
      {previous.map(d => (
        <button key={d.attemptId} type="button" className="link" disabled={busy || refreshing}
          onClick={() => switchDraft(draft, d)}>
          查看旧版草稿{previous.length > 1 && ' · ' + dateLabel(new Date(d.started).toISOString())}
        </button>
      ))}
    </div>
  )

  if (readOnly) {
    const newer = latest && latest.quiz_version !== draft.version ? latest : undefined
    const changes = comparing && newer ? questionChanges(questions, newer.questions) : []
    const recheck = () => {
      switchDraft(draft)
      setComparing(true)
      if (!newer) reload()
    }
    return (
      <div className="exam-workspace">
        <div className="exam-draft-view mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
          <TactileButton variant="outline" size="sm" disabled={busy} iconLeft={<ArrowLeft size={15} />}
            onClick={() => void requestLeave()}>返回测验目录</TactileButton>
          <div className="exam-draft-note" role="alert">
            <strong>{newer ? '试卷已更新' : '当前版本暂不可交卷'}，答案已保留</strong>
            {draft.conflict && !newer && <p>{draft.conflict}</p>}
            <p>{canSave ? '草稿仅保留在当前标签页。' : '浏览器无法暂存，请在离开或刷新前复制答案。'}
              {newer && '旧版答案不会自动填入新版。'}</p>
          </div>
          {error && <ErrorNotice error={error} />}
          {pendingNotice}
          {loadError && <ErrorNotice error={loadError} />}
          {comparing && !refreshing && !newer && !loadError && <p role="status">暂时没有可打开的新版，请稍后再检查。</p>}
          <div className="exam-draft-actions">
            {comparing && (
              <TactileButton variant="outline" size="sm" onClick={() => setComparing(false)}>
                返回草稿
              </TactileButton>
            )}
            {(!comparing || !newer) && (
              <TactileButton variant="outline" size="sm" disabled={busy} loading={refreshing}
                onClick={recheck}>{loadError || comparing ? '重新检查试卷' : '查看变化'}</TactileButton>
            )}
            {newer && (
              <TactileButton variant="primary" size="sm" disabled={busy}
                onClick={() => switchDraft(draft, restored ?? newDraft(newer, draft.mode))}>
                {restored ? '返回新版作答' : '开始新版作答'}
              </TactileButton>
            )}
          </div>
          {previousLinks}
          {comparing && newer ? (
            <section aria-label="试卷变化">
              <h1 className="text-lg">新版 · <MathText text={newer.title} /></h1>
              {changes.length ? (
                <ul className="list-disc pl-5">{changes.map(change => <li key={change}>{change}</li>)}</ul>
              ) : (
                <p>学生可见的题目没有变化，评分标准或试卷信息可能已调整。请重新核对后作答。</p>
              )}
              <DraftQuestions questions={newer.questions} />
            </section>
          ) : (
            <section aria-label="只读作答草稿">
              <h1 className="text-lg">作答草稿（只读） · <MathText text={draft.title} /></h1>
              <p className="muted">已答 {answered}/{total} 题 · {dateLabel(new Date(started).toISOString())} 开始</p>
              <DraftQuestions questions={questions} draft={draft} />
            </section>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="exam-workspace">
      <header className="exam-toolbar">
        <div>
          <button
            type="button"
            className="btn ghost"
            aria-label="退出测验"
            disabled={busy}
            onClick={() => void requestLeave()}
          >
            <ArrowLeft size={18} />
          </button>
          <h1
            className="m-0 min-w-0 flex-1 text-[15.5px] font-semibold text-[var(--ink)]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            <MathText text={draft.title} />
          </h1>
          <div className="exam-actions">
            <TactileButton
              variant="outline"
              size="sm"
              active={scratch}
              aria-pressed={scratch}
              iconLeft={<PencilRuler size={14} />}
              onClick={() => toggleScratch(!scratch)}
            >
              {scratch ? '收起草稿板' : '演算草稿板'}
            </TactileButton>
            <button type="button" className="link text-[13px]" onClick={() => askCopilot()}>
              <MessageCircle size={14} />
              AI 助教
            </button>
            <div className="flex items-center gap-1.5 orrery-tabular">
              <Timer size={16} className="text-[var(--muted)]" aria-hidden="true" />
              <SelectField
                value={String(minutes)}
                disabled={busy}
                onChange={(v) => setDraft((d) => ({ ...d, minutes: Number(v) }))}
                options={TIMER_OPTIONS}
                ariaLabel="计时模式"
                size="sm"
                className="w-[116px]"
              />
              <strong className="min-w-[46px] text-right font-mono text-[13.5px] text-[var(--ink)]">
                {duration}
              </strong>
            </div>
            <span className="orrery-tabular text-[13px] text-[var(--muted)]">
              已答 {answered}/{total}
            </span>
            <TactileButton
              variant="primary"
              size="sm"
              loading={busy}
              onClick={() => void requestSubmit()}
            >
              {busy ? '正在交卷…' : '交卷评分'}
            </TactileButton>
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
        <aside className="card exam-sheet" data-scroll-area="true" data-expanded={sheetOpen}>
          <button type="button" className="exam-sheet-toggle" aria-expanded={sheetOpen}
            aria-controls="exam-sheet-content" onClick={() => setSheetOpen(open => !open)}>
            <strong>答题卡 · 第 {index + 1}/{total} 题</strong>
            <span>{flagged.length > 0 && flagged.length + ' 题存疑 · '}{sheetOpen ? '收起' : '展开'}</span>
          </button>
          <div id="exam-sheet-content">
          <div className="flex items-center justify-between">
            <h2 className="section-title">答题卡</h2>
            <span className="orrery-tabular text-caption text-[var(--muted)]">共 {total} 题</span>
          </div>
          <div className="exam-grid">
            {questions.map((item, i) => {
              const done = Boolean(answers[item.id]?.trim())
              const flag = flagged.includes(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={busy}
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
          </div>
        </aside>

        <div className="min-w-0 max-w-3xl space-y-4">
          {previousLinks}
          {pendingNotice}
          {expired && (
            <div
              className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--brass)]/40 bg-[var(--brass-soft)] px-4 py-3 text-[13.5px] text-[var(--ink)]"
              role="status"
            >
              <Clock3 size={16} className="shrink-0 text-[var(--brass)]" />
              倒计时结束，已切换为累计用时。请检查答案后交卷。
            </div>
          )}

          {error && <ErrorNotice error={error} />}

          <section ref={questionRef} tabIndex={0} aria-label={"第 " + (index + 1) + " 题答题区"} className="card exam-question">
            <div className="row justify-between border-b border-[var(--line)] pb-4">
              <div className="row">
                <strong
                  className="text-base text-[var(--ink)]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  第 {index + 1} 题
                </strong>
                <span className="badge">{q.q_type === 'mcq' ? '单选题' : '简答题'}</span>
                <span className="orrery-tabular text-[13px] text-[var(--muted)]">
                  {levels[q.difficulty]} · {q.max_score} 分
                </span>
              </div>
              <div className="flex items-center gap-2">
                {q.q_type === 'mcq' && (
                  <button
                    type="button"
                    className="btn ghost text-[12.5px]"
                    aria-pressed={autoNext}
                    onClick={toggleAutoNext}
                    title="单选题首次选完后自动切到下一题，标记存疑时停留在本题"
                  >
                    <CheckCircle2
                      size={14}
                      className={autoNext ? 'text-[var(--emerald)]' : 'text-[var(--muted)]'}
                    />
                    {autoNext ? '自动下一题：开' : '自动下一题：关'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  aria-pressed={marked}
                  onClick={toggleFlag}
                >
                  <Flag
                    size={15}
                    className={marked ? 'fill-[var(--vermilion)] text-[var(--vermilion)]' : ''}
                  />
                  {marked ? '取消存疑' : '标记存疑'}
                </button>
              </div>
            </div>

            <MathText text={q.stem} className="stem my-6 block" />

            {q.q_type === 'mcq' ? (
              <ChoiceList options={q.options} value={answers[q.id]} onChange={setAnswer} disabled={busy} />
            ) : (
              <ShortAnswer key={q.id} value={answers[q.id] || ''} onChange={setAnswer} disabled={busy} />
            )}

            <div className="exam-checkpoints" role="group" aria-label="检查答案">
              <button type="button" disabled={busy || nextBlank < 0} onClick={() => jump(nextBlank)}>
                {nextBlank >= 0 ? '下一道未答' : answered === total ? '已全部作答' : '仅本题未答'}
                <span>{total - answered}</span>
              </button>
              <button type="button" disabled={busy || nextFlag < 0} onClick={() => jump(nextFlag)}>
                {nextFlag >= 0 ? '下一道存疑' : marked ? '仅本题存疑' : '暂无存疑'}
                <span>{flagged.length}</span>
              </button>
              {q.q_type === 'mcq' && answers[q.id] &&
                <button type="button" disabled={busy} onClick={() => setAnswer('')}>清除选择</button>}
            </div>
            <div className="flex justify-between gap-3 border-t border-[var(--line)] pt-5">
              <TactileButton
                variant="outline"
                size="md"
                disabled={busy || !index}
                iconLeft={<ChevronLeft size={15} />}
                onClick={() => jump(index - 1)}
              >
                上一题
              </TactileButton>
              {index + 1 < total ? (
                <TactileButton
                  variant="primary"
                  size="md"
                  disabled={busy}
                  iconRight={<ChevronRight size={15} />}
                  onClick={() => jump(index + 1)}
                >
                  下一题
                </TactileButton>
              ) : (
                <TactileButton
                  variant="primary"
                  size="md"
                  loading={busy}
                  onClick={() => void requestSubmit()}
                >
                  {busy ? '正在交卷…' : '交卷评分'}
                </TactileButton>
              )}
            </div>
          </section>

          <div className="space-y-1 text-center text-caption text-[var(--muted)]">
            <p className="m-0 leading-5">
              聚焦答题区后，← / → 切换题目{q.q_type === 'mcq' && ' · 1–4 或 A–D 选择答案'} · F 标记或取消存疑
            </p>
            <p className="m-0">
              {canSave ? '答案已暂存在当前浏览器标签页' : '浏览器未启用暂存，离开页面后答案可能丢失'}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

type ReviewFilter = 'mistakes' | 'all'

function Review({ id }: { id: number }) {
  const { user, navigate } = useWorkspace()
  const [params] = useSearchParams()
  const fromHistory = params.get('from') === 'history'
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
  const stateOfGrade = data && gradeState(data.status, data.answers)
  const pending = stateOfGrade === 'pending'
  const failed = stateOfGrade === 'failed'
  const final = stateOfGrade === 'graded'
  const [pollError, setPollError] = useState('')
  const [viewMode, setViewMode] = useState<ReviewFilter | null>(null)
  const [focusPoint, setFocusPoint] = useState('')
  const [focusedAnswerId, setFocusedAnswerId] = useState<number | null>(null)
  const focusTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (focusTimer.current !== null) window.clearTimeout(focusTimer.current)
    }
  }, [])

  useEffect(() => {
    // Submissions reopened in a new tab do not include the original grading task ID.
    if (!pending || task || error || loading) return
    let active = true
    let failures = 0
    let timer = window.setTimeout(check, 10000)
    async function check() {
      try {
        const result = await api.get<Result>('/api/submissions/' + id)
        if (!active) return
        failures = 0
        setPollError('')
        if (result.data.status !== 'pending_short_grading') reload()
        else timer = window.setTimeout(check, 10000)
      } catch (e) {
        if (!active) return
        failures += 1
        setPollError(errorMessage(e))
        const backoffMs = Math.min(30000, 10000 + failures * 5000)
        timer = window.setTimeout(check, backoffMs)
      }
    }
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, pending, task, error, loading, reload])

  const indexedAnswers = useMemo(
    () => (data?.answers ?? []).map((item, idx) => ({ item, order: idx + 1 })),
    [data?.answers],
  )

  const missedEntries = useMemo(
    () => indexedAnswers.filter(({ item }) => item.is_correct != null && markState(item) !== 'full'),
    [indexedAnswers],
  )
  const correctCount = useMemo(
    () => indexedAnswers.filter(({ item }) => markState(item) === 'full').length,
    [indexedAnswers],
  )
  const pendingCount = useMemo(
    () => indexedAnswers.filter(({ item }) => item.is_correct == null).length,
    [indexedAnswers],
  )
  const weakPoints = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { item } of missedEntries) {
      const kp = item.knowledge_point?.trim()
      if (kp) counts.set(kp, (counts.get(kp) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
  }, [missedEntries])

  const activeFilter: ReviewFilter = missedEntries.length ? (viewMode ?? 'mistakes') : 'all'
  const activePoint = activeFilter === 'mistakes' && weakPoints.some(([kp]) => kp === focusPoint) ? focusPoint : ''

  const displayedEntries = useMemo(() => {
    if (activePoint) return missedEntries.filter(({item}) => item.knowledge_point?.trim() === activePoint)
    if (activeFilter === 'mistakes') return missedEntries
    return indexedAnswers
  }, [activeFilter, indexedAnswers, missedEntries, activePoint])

  const filterOptions = useMemo(
    () => [
      { value: 'mistakes' as const, label: '失分复盘', badge: missedEntries.length },
      { value: 'all' as const, label: '全部题目', badge: indexedAnswers.length },
    ],
    [indexedAnswers.length, missedEntries.length],
  )

  function jumpToAnswer(answerId: number) {
    setFocusedAnswerId(answerId)
    if (focusTimer.current !== null) window.clearTimeout(focusTimer.current)
    focusTimer.current = window.setTimeout(() => setFocusedAnswerId(null), 2400)
    window.requestAnimationFrame(() => {
      const el = document.getElementById('review-q-' + answerId)
      el?.focus({ preventScroll: true })
      el?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' })
    })
  }

  return (
    <div className="exam-review mx-auto max-w-5xl space-y-6 pb-14">
      {/* Masthead */}
      <header className="space-y-3 border-b border-[var(--line)] pb-5 pt-1">
        <div className="flex items-center justify-between gap-4">
          <div className="orrery-section-num">测验复盘与错题归因</div>
          <TactileButton
            variant="ghost"
            size="sm"
            iconLeft={<ArrowLeft size={14} />}
            onClick={() => navigate(fromHistory ? '/exams?tab=history' : '/exams')}
          >
            {fromHistory ? '返回历史记录' : '返回测验目录'}
          </TactileButton>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h1
              className="m-0 text-[24px] font-semibold leading-snug tracking-[-0.02em] text-[var(--ink)] sm:text-[28px]"
              style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
            >
              <MathText text={data?.quiz_title || '测验结果'} />
            </h1>
            {data && (
              <p className="m-0 text-caption text-[var(--muted)] orrery-tabular">
                {subjects[data.subject] ?? data.subject} · {dateLabel(data.submitted_at)} · 共{' '}
                {data.answers.length} 题
              </p>
            )}
          </div>

          {data && (
            <div className="flex shrink-0 items-baseline gap-7 orrery-tabular">
              <div>
                <div className="text-caption text-[var(--muted)]">
                  {final ? '总得分' : '已批部分得分'}
                </div>
                <div className="mt-0.5 text-[24px] font-semibold leading-none text-[var(--ink)]">
                  {data.total_score}
                  <span className="ml-1 text-sm font-normal text-[var(--muted)]">
                    / {data.max_score}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-caption text-[var(--muted)]">
                  {final ? '得分率' : '最终成绩'}
                </div>
                <div
                  className="mt-0.5 text-[24px] font-semibold leading-none"
                  style={{
                    color:
                      !final ? 'var(--muted)' : data.accuracy_pct >= 80
                        ? 'var(--emerald)'
                        : data.accuracy_pct < 60
                          ? 'var(--vermilion)'
                          : 'var(--indigo)',
                  }}
                >
                  {final ? data.accuracy_pct + '%' : '待定'}
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {error && <ErrorNotice error={error} retry={reload} />}
      {loading && !data && <Loading />}

      {data && (
        <>
          {pending && task && (
            <TaskProgress id={task} onSuccess={reload} onFailure={reload} hideFailure />
          )}
          {pending && pollError && <ErrorNotice error={pollError} />}
          {!final && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-sm">
              <p role="status" className="m-0 text-[var(--ink-2)]">
                {failed
                  ? '自动批改失败，已保留作答。请联系教师复核，最终成绩待定。'
                  : '简答题待批改，最终成绩待定。'}
              </p>
              {pendingCount > 0 && (
                <button className="link" type="button" onClick={() => {
                  setViewMode('all')
                  const first = data.answers.find(a => a.is_correct == null)
                  if (first) jumpToAnswer(first.answer_id)
                }}>查看未批题（{pendingCount}）</button>
              )}
              <TactileButton
                variant="outline"
                size="sm"
                onClick={() => {
                  setPollError('')
                  reload()
                }}
              >
                刷新成绩
              </TactileButton>
            </div>
          )}

          {/* Mistake-First Summary Ledger */}
          {missedEntries.length > 0 ? (
            <section
              aria-label="本次失分复盘摘要"
              className="space-y-3.5 rounded-[var(--radius-md)] border border-[var(--line)] border-l-[3px] border-l-[var(--vermilion)] bg-[var(--surface)] px-5 py-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="space-y-1">
                  <h2
                    className="m-0 text-[17px] font-semibold text-[var(--ink)]"
                    style={{ fontFamily: 'var(--font-serif)' }}
                  >
                    本次有{' '}
                    <span className="orrery-tabular text-[var(--vermilion)]">
                      {missedEntries.length}
                    </span>{' '}
                    题值得复盘
                  </h2>
                  <p className="m-0 text-caption text-[var(--muted)] orrery-tabular">
                    满分 {correctCount} 题 · 失分 {missedEntries.length} 题
                    {pendingCount > 0 ? ` · 待批改 ${pendingCount} 题` : ''}
                    {weakPoints.length > 0 && ' · 涉及 ' + weakPoints.length + ' 个考点'}
                  </p>
                </div>
                <span className="text-caption text-[var(--muted)]">点击题号直达错题解析</span>
              </div>

              {weakPoints.length > 0 && <div className="exam-points" role="group" aria-label="按失分考点筛选">
                <button type="button" aria-pressed={activeFilter === 'mistakes' && !activePoint}
                  onClick={() => { setViewMode('mistakes'); setFocusPoint('') }}>全部失分题</button>
                {weakPoints.map(([kp,count]) =>
                  <button key={kp} type="button" aria-pressed={activePoint === kp} onClick={() => {
                    setViewMode('mistakes')
                    setFocusPoint(activePoint === kp ? '' : kp)
                  }}><MathText text={kp} /><span>{count}</span></button>)}
              </div>}
              <div className="flex flex-wrap gap-2">
                {(activePoint ? displayedEntries : missedEntries).map(({ item, order }) => (
                  <button
                    key={item.answer_id}
                    type="button"
                    onClick={() => jumpToAnswer(item.answer_id)}
                    className="inline-flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--bg)] px-2.5 py-1.5 text-caption text-[var(--ink)] transition-colors hover:border-[var(--vermilion)] hover:bg-[var(--vermilion-soft)]"
                  >
                    <span className="orrery-tabular font-semibold text-[var(--vermilion)]">
                      第 {order} 题
                    </span>
                    <span className="max-w-[160px] truncate text-[var(--ink-2)]">
                      <MathText text={item.knowledge_point || '综合'} />
                    </span>
                    <span className="orrery-tabular text-[var(--muted)]">
                      {item.score}/{item.max_score}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : (
            isPerfect(data.status, data.answers, data.total_score, data.max_score) && (
              <section
                aria-label="全卷满分摘要"
                className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--line)] border-l-[3px] border-l-[var(--emerald)] bg-[var(--surface)] px-5 py-3.5"
              >
                <CheckCircle2 size={18} className="shrink-0 text-[var(--emerald)]" />
                <div className="text-sm text-[var(--ink)]">
                  本次作答全部正确（<span className="orrery-tabular font-medium">{correctCount}</span>{' '}
                  题），无失分错题。可继续抽查每道题的通法与变式。
                </div>
              </section>
            )
          )}

          {/* Filter Bar */}
          {missedEntries.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedControl
                options={filterOptions}
                value={activeFilter}
                onChange={value => { setViewMode(value); setFocusPoint('') }}
                size="sm"
                tone="vermilion"
                ariaLabel="复盘筛选"
              />
              <span className="text-caption text-[var(--muted)]">
                {activePoint ? '已筛选 ' + activePoint + ' · ' + displayedEntries.length + ' 题' : activeFilter === 'mistakes'
                  ? '默认优先聚焦失分题目，随时可切换查看全卷'
                  : '正在按原卷题号顺序查看全部题目'}
              </span>
            </div>
          )}

          {/* Question Review Ledger */}
          <div className="space-y-4">
            {displayedEntries.map(({ item: a, order }, index) => {
              const isMissed = a.is_correct != null && markState(a) !== 'full'
              const notes = feedbackText(a.ai_feedback)
              const isFocused = focusedAnswerId === a.answer_id
              return (
                <article
                  id={'review-q-' + a.answer_id}
                  tabIndex={-1}
                  aria-label={'第 ' + order + ' 题，' + (a.is_correct == null ? '待复核' :
                    (isMissed ? '失分，' : '满分，') + a.score + ' / ' + a.max_score + ' 分')}
                  key={a.answer_id}
                  className="card stack scroll-mt-24 transition-colors"
                  style={
                    isFocused
                      ? {
                          borderColor: 'var(--vermilion)',
                          boxShadow: '0 0 0 3px var(--vermilion-soft)',
                        }
                      : isMissed
                        ? { borderLeft: '3px solid var(--vermilion)' }
                        : undefined
                  }
                >
                  <div className="row justify-between border-b border-[var(--line)] pb-3">
                    <div className="row">
                      <strong
                        className="orrery-tabular text-[15.5px] text-[var(--ink)]"
                        style={{ fontFamily: 'var(--font-serif)' }}
                      >
                        第 {order} 题
                      </strong>
                      <span className="badge">
                        <MathText text={a.knowledge_point} />
                      </span>
                      <span className="badge">{a.teacher_override_score != null && '已复核 · '}
                        {markState(a) === 'partial' ? '部分得分' : a.is_correct == null
                          ? (failed ? '待教师复核' : '待批改') : a.is_correct ? '满分' : '未得分'}</span>
                    </div>
                    <strong className="orrery-tabular text-sm text-[var(--ink)]">
                      {a.is_correct == null ? '—' : a.score} / {a.max_score} 分
                    </strong>
                  </div>

                  <MathText className="stem" text={a.stem} />

                  {a.q_type === 'mcq' && (
                    <ChoiceList
                      options={a.options}
                      value={a.student_answer}
                      correct={a.correct_answer}
                    />
                  )}

                  <Explanation
                    answer={a.correct_answer}
                    response={a.student_answer}
                    explanation={a.explanation}
                  />

                  {a.q_type === 'short' && notes && a.is_correct != null && (
                    <div className="border-t border-[var(--line)] pt-4">
                      <h3 className="mb-2 text-sm font-semibold text-[var(--ink)]">
                        {a.teacher_override_score != null ? '教师复核与评分反馈' : '分步评分反馈'}
                      </h3>
                      <MathText className="leading-7 text-[var(--ink-2)]" text={notes} />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--line)] pt-3.5">
                    {displayedEntries.length > 1 && (
                      <button type="button" className="link mr-auto" onClick={() =>
                        jumpToAnswer(displayedEntries[(index + 1) % displayedEntries.length].item.answer_id)}>
                        {index + 1 === displayedEntries.length ? '回到首题' : activeFilter === 'mistakes' ? '下一道失分题' : '下一题'}
                        <ArrowRight size={14}/>
                      </button>
                    )}
                    <TutorTrigger
                      questionId={a.question_id}
                      stem={a.stem}
                      knowledgePoint={a.knowledge_point}
                      wrongAnswer={isMissed ? a.student_answer : ''}
                    />
                    <TactileButton
                      variant={isMissed ? 'vermilion' : 'outline'}
                      size="sm"
                      iconRight={<ArrowUpRight size={14} />}
                      onClick={() => navigate(`/learn?review_submission=${data.submission_id}&review_answer=${a.answer_id}`)}
                    >
                      带本题去讲堂追问
                    </TactileButton>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
