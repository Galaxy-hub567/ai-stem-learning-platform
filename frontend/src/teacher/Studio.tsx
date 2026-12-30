import { useEffect, useMemo, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import { FolioFigure } from '../design/FolioFigure'
import { useLocation, useSearchParams } from 'react-router-dom'
import {
  FilePenLine,
  ClipboardCheck,
  FileJson,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { api, canonicalServerKey, errorMessage, getActiveBaseUrl } from '../api'
import { confirmAction, FolioTabs, TactileButton } from '../design'
import { Empty, ErrorNotice, Loading, MathText, TaskProgress, useLoad, useWorkspace } from '../ui'
import type { AsyncTaskOut, QuizSummaryOut } from '../types'
import { compactDate, Provinces, Status, Subjects, SubjectTag } from './shared'
import CreateQuiz, { methods } from './CreateQuiz'
import QuizEditor from './QuizEditor'
import QuizRecoveryBar from './QuizRecoveryBar'
import {
  buildStudioSearchParams,
  clearQuizRecovery,
  isRecoverableTaskFailure,
  loadQuizRecovery,
  pruneOtherUsersQuizRecoveries,
  saveQuizRecovery,
  type QuizRecoveryDraft,
} from './quizRecovery'

type StatusTab = '' | 'draft' | 'published'
type QuizPage = { items: QuizSummaryOut[]; page: number; page_size: number; total: number }
const PAGE_SIZE = 20

export default function Studio() {
  const [params, setParams] = useSearchParams()
  const { notify, provinces, navigate, user } = useWorkspace()
  const [subject, setSubject] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [keyword, setKeyword] = useState('')
  const [position, setPosition] = useState({ filter: '', page: 1 })
  const returnToQuiz = useRef<number | null>(null)
  const table = useRef<HTMLDivElement>(null)
  const paging = useRef(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [withdrawingId, setWithdrawingId] = useState<number | null>(null)
  const [terminalTask, setTerminalTask] = useState<AsyncTaskOut | null>(null)
  const [recoverTaskId, setRecoverTaskId] = useState<string | null>(null)
  const [recoveryRevision, setRecoveryRevision] = useState(0)

  const serverKey = canonicalServerKey(getActiveBaseUrl())
  const { state } = useLocation()
  const drill = state?.teacher === user.id && state.server === serverKey && typeof state.drill === 'string'
    ? state.drill.trim().slice(0, 200) : undefined
  const province = params.get('province') || 'ALL'
  const status = (params.get('status') || '') as StatusTab
  const rawQuiz = Number(params.get('quiz'))
  const quiz = Number.isInteger(rawQuiz) && rawQuiz > 0 ? rawQuiz : 0
  const taskId = params.get('task')
  const create = methods.find((m) => m.id === params.get('create'))
  const rawCreateResource = Number(params.get('resource'))
  const initialCreateResourceId =
    Number.isInteger(rawCreateResource) && rawCreateResource > 0 ? rawCreateResource : undefined
  const initialCreateSubject = params.get('subject') || undefined

  useEffect(() => {
    pruneOtherUsersQuizRecoveries(serverKey, user.id)
    setTerminalTask(null)
    setRecoverTaskId(null)
    setRecoveryRevision((v) => v + 1)
  }, [serverKey, user.id])

  const matchedTerminalTask =
    taskId && terminalTask && terminalTask.task_id === taskId ? terminalTask : null
  const recoverableStatus = isRecoverableTaskFailure(matchedTerminalTask, user.id)

  const activeRecovery = useMemo(() => {
    if (!taskId || !recoverableStatus) return null
    return loadQuizRecovery({ serverKey, userId: user.id, taskId })
  }, [serverKey, user.id, taskId, recoverableStatus, recoveryRevision])

  const modalRecovery = useMemo(() => {
    if (create?.id !== 'ai' || !recoverTaskId || recoverTaskId !== taskId || !recoverableStatus) {
      return undefined
    }
    const record = loadQuizRecovery({ serverKey, userId: user.id, taskId: recoverTaskId })
    if (!record) return undefined
    return {
      draft: record.draft,
      status: recoverableStatus,
      errorMessage: matchedTerminalTask?.error_msg,
    }
  }, [
    create?.id,
    recoverTaskId,
    taskId,
    recoverableStatus,
    serverKey,
    user.id,
    matchedTerminalTask?.error_msg,
    recoveryRevision,
  ])

  const provinceName = useMemo(() => {
    const map = new Map(provinces.map((p) => [p.code, p.name]))
    return (code: string) => map.get(code) ?? (code === 'ALL' ? '全国通用' : code)
  }, [provinces])

  useEffect(() => {
    const timer = window.setTimeout(() => setKeyword(searchQuery.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [searchQuery])
  const filter = JSON.stringify([serverKey, user.id, status, subject, province, keyword])
  const page = position.filter === filter ? position.page : 1
  const searching = keyword !== searchQuery.trim()
  const hasFilters = Boolean(status || subject || province !== 'ALL' || searchQuery.trim())
  const { data, error, reload, loading } = useLoad<QuizPage | null>(async () => {
    if (quiz) return null
    const filters = {
      province_code: province !== 'ALL' ? province : undefined,
      status: status || undefined,
      subject: subject || undefined,
    }
    try {
      return (await api.get<QuizPage>('/api/quizzes/teacher/page', {
        params: { ...filters, q: keyword || undefined, page, page_size: PAGE_SIZE },
      })).data
    } catch (e) {
      // Desktop clients may connect to an earlier classroom server.
      if (!isAxiosError(e) || e.response?.status !== 404) throw e
      const rows = (await api.get<QuizSummaryOut[]>('/api/quizzes', { params: filters })).data
      const term = keyword.toLowerCase()
      const matches = rows.filter(item => [item.title, item.source_origin, item.grade_hint, provinceName(item.province_code)]
        .some(value => value?.toLowerCase().includes(term)))
      const current = Math.min(page, Math.max(1, Math.ceil(matches.length / PAGE_SIZE)))
      return { items: matches.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE), total: matches.length,
        page: current, page_size: PAGE_SIZE }
    }
  }, [filter, page, quiz])
  const filtered = data?.items ?? []
  const pages = data ? Math.ceil(data.total / data.page_size) : 0
  useEffect(() => {
    if (quiz || !data || loading || searching) return
    if (position.filter !== filter || position.page !== data.page) setPosition({ filter, page: data.page })
    if (returnToQuiz.current !== null || paging.current) {
      const button = table.current?.querySelector<HTMLButtonElement>(`[data-paper="${returnToQuiz.current}"]`)
      const target = button ?? table.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: button ? 'center' : 'start' })
      returnToQuiz.current = null
      paging.current = false
    }
  }, [data, filter, loading, position, quiz, searching])

  function turnPage(next: number) {
    paging.current = true
    setPosition({ filter, page: next })
  }

  function buildParams(overrides: Record<string, string | undefined>) {
    return buildStudioSearchParams({ province, status, taskId }, overrides)
  }

  function edit(id: number) {
    returnToQuiz.current = id
    setRecoverTaskId(null)
    setParams(buildParams({ quiz: String(id), create: undefined }))
  }

  function list() {
    setRecoverTaskId(null)
    setParams(buildParams({ quiz: undefined, create: undefined, task: undefined }))
  }

  function closeCreateModal() {
    setRecoverTaskId(null)
    setParams(buildParams({ create: undefined }), { replace: true })
  }

  function dismissTaskPanel(discard = false) {
    if (discard && taskId) {
      clearQuizRecovery({ serverKey, userId: user.id, taskId })
      setRecoveryRevision((v) => v + 1)
    }
    setTerminalTask(null)
    setRecoverTaskId(null)
    setParams(buildParams({ task: undefined }), { replace: true })
    if (discard) {
      notify('已清理本次暂存的出题参数')
    }
  }

  function handleRestoreFromTask() {
    if (!taskId || !activeRecovery) return
    setRecoverTaskId(taskId)
    setParams(buildParams({ create: 'ai' }), { replace: true })
  }

  function handleTaskQueued(newTaskId: string, draft: QuizRecoveryDraft) {
    saveQuizRecovery({ serverKey, userId: user.id, taskId: newTaskId }, draft)
    if (modalRecovery && recoverTaskId && recoverTaskId !== newTaskId) {
      clearQuizRecovery({ serverKey, userId: user.id, taskId: recoverTaskId })
    }
    setTerminalTask(null)
    setRecoverTaskId(null)
    setRecoveryRevision((v) => v + 1)
    setParams(buildParams({ task: newTaskId, create: undefined }), { replace: true })
  }

  async function handleWithdrawQuiz(item: QuizSummaryOut) {
    const ok = await confirmAction({
      title: '撤回已发布试卷',
      description: (
        <>
          确定撤回《<MathText text={item.title} />》至草稿状态吗？撤回后学生端将立即不再显示该卷，但已提交的学生答卷与成绩记录会完整保留。
        </>
      ),
      confirmLabel: '确认撤回',
      cancelLabel: '取消',
      tone: 'default',
      icon: <Undo2 size={17} strokeWidth={1.9} />,
    })
    if (!ok) return
    setWithdrawingId(item.id)
    try {
      await api.post('/api/quizzes/' + item.id + '/withdraw')
      notify('试卷已撤回至草稿（已交答卷已保留）')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setWithdrawingId(null)
    }
  }

  async function handleDeleteQuiz(item: QuizSummaryOut) {
    const subCount = item.submission_count ?? 0
    const ok = await confirmAction({
      title: subCount > 0 ? `删除试卷（含 ${subCount} 份学生答卷）` : '删除试卷',
      description: (
        <>
          {subCount > 0 ? (
            <>
              《<MathText text={item.title} />》已有 <strong>{subCount} 份学生答卷</strong>。如果只是想停止向学生开放，建议点行内「撤回」以保留成绩；确认删除将永久清除所有试题、答卷与错题记录，无法恢复。
            </>
          ) : (
            <>
              确定删除《<MathText text={item.title} />》吗？相关试题和草稿内容将被永久清除，无法恢复。
            </>
          )}
        </>
      ),
      confirmLabel: subCount > 0 ? '仍要永久删除' : '确认删除',
      cancelLabel: '取消',
      tone: 'danger',
      icon: <Trash2 size={17} strokeWidth={1.9} />,
    })
    if (!ok) return
    setDeletingId(item.id)
    try {
      await api.delete('/api/quizzes/' + item.id)
      notify('试卷已删除')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setDeletingId(null)
    }
  }

  if (quiz) return <QuizEditor key={quiz} id={quiz} close={list} />

  return (
    <div className="tw-page tw-folio tw-papers">
      <header className="tw-masthead">
        <FolioFigure instrument="quill" />
        <div className="tw-masthead__copy">
          <div className="tw-masthead__kicker">
            <span className="orrery-section-num">试卷工坊</span>
          </div>
          <h1 className="tw-masthead__title">我的试卷</h1>
          <p className="tw-masthead__desc">
            按考点出题，或导入已有试卷。发布前可以逐题修改。
          </p>
        </div>
        <div className="tw-masthead__actions tw-studio-actions">
          <TactileButton
            variant="outline"
            size="sm"
            iconLeft={<FileSpreadsheet size={14} />}
            onClick={() => setParams(buildParams({ create: 'bulk' }))}
          >
            批量导入
          </TactileButton>
          <TactileButton
            variant="outline"
            size="sm"
            iconLeft={<FileJson size={14} />}
            onClick={() => setParams(buildParams({ create: 'import' }))}
          >
            辅助导入
          </TactileButton>
          <TactileButton
            variant="outline"
            size="sm"
            iconLeft={<Plus size={15} />}
            onClick={() => setParams(buildParams({ create: 'manual' }))}
          >
            手工创建
          </TactileButton>
          <TactileButton
            variant="primary"
            size="sm"
            iconLeft={<FilePenLine size={15} />}
            onClick={() => {
              setRecoverTaskId(null)
              setParams(buildParams({ create: 'ai' }))
            }}
          >
            AI 出题
          </TactileButton>
        </div>
      </header>

      {taskId && (
        <section className="tw-panel">
          <div className="tw-panel__header">
            <div className="tw-section-head__title-row">
              <h2 className="tw-section-head__title">出题进度</h2>
            </div>
            <TactileButton
              variant="ghost"
              size="xs"
              onClick={() => dismissTaskPanel(false)}
              aria-label="隐藏出题进度"
              title="隐藏后仍可在任务中心查看"
            >
              <X size={15} />
            </TactileButton>
          </div>
          <div className="tw-panel__body">
            <div className="tw-task-stack">
              <TaskProgress
                id={taskId}
                onSuccess={(task) => {
                  clearQuizRecovery({
                    serverKey,
                    userId: user.id,
                    taskId: task.task_id || taskId,
                  })
                  setTerminalTask(null)
                  setRecoverTaskId(null)
                  setRecoveryRevision((v) => v + 1)
                  const id = Number(task.result?.quiz_id)
                  if (id) {
                    notify('已生成试卷草稿，请核对题目后发布')
                    setParams(buildParams({ quiz: String(id), task: undefined }), { replace: true })
                  } else {
                    reload()
                    setParams(buildParams({ task: undefined }), { replace: true })
                  }
                }}
                onFailure={(task) => {
                  if (isRecoverableTaskFailure(task, user.id)) {
                    setTerminalTask(task)
                    setRecoveryRevision((v) => v + 1)
                  }
                }}
              />
              {recoverableStatus && activeRecovery && (
                <QuizRecoveryBar
                  status={recoverableStatus}
                  draft={activeRecovery.draft}
                  provinceLabel={provinceName(activeRecovery.draft.province_code)}
                  onRestore={handleRestoreFromTask}
                  onDiscard={() => dismissTaskPanel(true)}
                />
              )}
            </div>
          </div>
        </section>
      )}

      <section className="tw-panel">
        <div className="tw-toolbar">
          <FolioTabs<StatusTab>
            variant="underline"
            accent="vermilion"
            size="sm"
            ariaLabel="按发布状态筛选试卷"
            value={status}
            onChange={(nextStatus) => setParams(buildParams({ status: nextStatus }))}
            items={[
              { id: '', label: '全部试卷' },
              { id: 'draft', label: '草稿' },
              { id: 'published', label: '已发布' },
            ]}
          />
          <div className="tw-toolbar__controls sm:justify-end">
            <div className="tw-search-input">
              <Search size={14} className="tw-search-input__icon" />
              <input
                type="search"
                aria-label="筛选试卷标题"
                maxLength={200}
                placeholder="筛选标题、出处或考区…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="tw-filter-chip">
              <Subjects all size="sm" value={subject} change={setSubject} />
            </div>
            <div className="tw-filter-chip--wide">
              <Provinces
                all
                size="sm"
                value={province}
                change={(nextProv) => setParams(buildParams({ province: nextProv }))}
              />
            </div>
          </div>
        </div>

        {hasFilters && <div className="tw-filter-result">
          <span role="status">{loading || searching ? '正在筛选…' : error ? '筛选失败' : `匹配 ${data?.total ?? 0} 份试卷`}</span>
          <button type="button" onClick={() => {
            setSubject('')
            setSearchQuery('')
            setKeyword('')
            setParams(buildParams({ province: 'ALL', status: '' }), { replace: true })
          }}>清除筛选</button>
        </div>}
        {searching || (loading && !data) ? (
          <Loading />
        ) : error ? (
          <div className="p-4">
            <ErrorNotice error={error} retry={reload} />
          </div>
        ) : !filtered.length ? (
          <div className="p-4">
            <Empty
              title={hasFilters ? '没有匹配的试卷' : '创建第一份试卷'}
              description={hasFilters ? '换个关键词，或放宽筛选条件。' : '从上方导入已有试卷，也可以用讲义出题或手工编写。'}
            />
          </div>
        ) : (
          <div ref={table} tabIndex={-1} className="tw-table-wrap" data-scroll-area="true">
            <table className="tw-table">
              <thead>
                <tr>
                  <th>试卷名称与来源</th>
                  <th>学科 · 考区</th>
                  <th>状态</th>
                  <th>题量</th>
                  <th>更新时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((q) => (
                  <tr key={q.id}>
                    <td className="max-w-[400px]">
                      <button type="button" data-paper={q.id} className="teacher-title" onClick={() => edit(q.id)}>
                        <MathText text={q.title} />
                      </button>
                      {(q.grade_hint || q.source_origin) && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          {q.grade_hint && <span className="badge text-caption">{q.grade_hint}</span>}
                          {q.source_origin && (
                            <span className="badge teal text-caption">{q.source_origin}</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-2 flex-wrap">
                        <SubjectTag subject={q.subject} />
                        <span className="text-caption muted">{provinceName(q.province_code)}</span>
                      </div>
                    </td>
                    <td>
                      <Status status={q.status} />
                    </td>
                    <td className="font-mono text-[13px] text-[var(--ink)]">
                      {q.question_count}
                      <span className="muted text-caption ml-1">题</span>
                    </td>
                    <td className="font-mono text-caption muted whitespace-nowrap">
                      {compactDate(q.updated_at)}
                    </td>
                    <td>
                      <div className="teacher-actions">
                        {(q.status === 'published' || (q.submission_count ?? 0) > 0) && (
                            <TactileButton
                              variant="ghost"
                              size="xs"
                              iconLeft={<ClipboardCheck size={13} />}
                              onClick={() => navigate('/teacher/review?quiz=' + q.id)}
                            >
                              {q.status === 'published' ? '答卷' : '历史答卷'}
                              {!!q.submission_count && <span className="font-mono">{q.submission_count}</span>}
                            </TactileButton>
                        )}
                        {q.status === 'published' && (
                            <TactileButton
                              variant="ghost"
                              size="xs"
                              loading={withdrawingId === q.id}
                              iconLeft={<Undo2 size={13} />}
                              title="撤回至草稿（保留已交答卷）"
                              onClick={() => void handleWithdrawQuiz(q)}
                            >
                              撤回
                            </TactileButton>
                        )}
                        <TactileButton
                          variant="outline"
                          size="xs"
                          iconLeft={<Pencil size={13} />}
                          onClick={() => edit(q.id)}
                        >
                          编辑
                        </TactileButton>
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          loading={deletingId === q.id}
                          title="删除试卷"
                          aria-label="删除试卷"
                          onClick={() => void handleDeleteQuiz(q)}
                        >
                          <Trash2 size={14} />
                        </TactileButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && pages > 1 && !error && !searching && (
          <nav className="tw-filter-result" aria-label="试卷分页">
            <button type="button" disabled={loading || data.page <= 1} onClick={() => turnPage(data.page - 1)}>上一页</button>
            <span role="status">第 {data.page} / {pages} 页 · 共 {data.total} 份</span>
            <button type="button" disabled={loading || data.page >= pages} onClick={() => turnPage(data.page + 1)}>下一页</button>
          </nav>
        )}
      </section>

      {create && (
        <CreateQuiz
          key={
            modalRecovery
              ? `recover:${recoverTaskId}`
              : `create:${create.id}:${initialCreateResourceId ?? ''}:${initialCreateSubject ?? ''}`
          }
          initial={create.id}
          initialResourceId={modalRecovery ? undefined : initialCreateResourceId}
          initialSubject={modalRecovery ? undefined : initialCreateSubject}
          initialFocus={create.id === 'ai' && !modalRecovery ? drill : undefined}
          recovery={modalRecovery}
          close={closeCreateModal}
          queued={handleTaskQueued}
          created={(id, createdStatus) => {
            setRecoverTaskId(null)
            notify(createdStatus === 'published' ? '试卷已导入并立即发布' : '试卷草稿已创建')
            setParams(buildParams({ quiz: String(id), create: undefined }), { replace: true })
          }}
        />
      )}
    </div>
  )
}
