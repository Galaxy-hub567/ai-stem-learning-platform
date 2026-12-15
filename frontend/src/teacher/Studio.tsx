import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bot, ClipboardCheck, FileSpreadsheet, Pencil, Plus, Trash2, X } from 'lucide-react'
import { api } from '../api'
import { Empty, ErrorNotice, Loading, MathText, PageTitle, TaskProgress, useLoad, useWorkspace } from '../ui'
import type { QuizSummaryOut } from '../types'
import { ConfirmDelete, localDate, Status, Subjects, subjects } from './shared'
import CreateQuiz, { methods } from './CreateQuiz'
import QuizEditor from './QuizEditor'

const tabs = [
  ['', '全部试卷'],
  ['draft', '草稿'],
  ['published', '已发布'],
]

export default function Studio() {
  const [params, setParams] = useSearchParams()
  const { notify, provinces, navigate } = useWorkspace()
  const [subject, setSubject] = useState('')
  const [remove, setRemove] = useState<QuizSummaryOut>()
  const province = params.get('province') || ''
  const status = params.get('status') || ''
  const rawQuiz = Number(params.get('quiz'))
  const quiz = Number.isInteger(rawQuiz) && rawQuiz > 0 ? rawQuiz : 0
  const taskId = params.get('task')
  const create = methods.find((m) => m.id === params.get('create'))
  const { data, error, reload, loading } = useLoad(
    async () =>
      quiz
        ? []
        : (
            await api.get<QuizSummaryOut[]>('/api/quizzes', {
              params: {
                province_code: province && province !== 'ALL' ? province : undefined,
                status: status || undefined,
                subject: subject || undefined,
              },
            })
          ).data,
    [status, subject, quiz, province],
  )
  function edit(id: number) {
    setParams({ quiz: String(id), ...(status ? { status } : {}) })
  }
  function list() {
    setParams(status ? { status } : {})
  }
  if (quiz) return <QuizEditor key={quiz} id={quiz} close={list} />
  return (
    <div className="stack">
      <PageTitle
        title="试卷工坊"
        description="支持 AI 出题、CSV/Markdown 批量导入成套真题、网页版辅助导入与手工校订发布。"
      >
        <button className="btn" onClick={() => setParams({ ...(status ? { status } : {}), create: 'bulk' })}>
          <FileSpreadsheet size={16} />
          批量导入 CSV/MD
        </button>
        <button
          className="btn"
          onClick={() => setParams({ ...(status ? { status } : {}), create: 'manual' })}
        >
          <Plus size={17} />
          手工创建
        </button>
        <button
          className="btn primary"
          onClick={() => setParams({ ...(status ? { status } : {}), create: 'ai' })}
        >
          <Bot size={17} />
          AI 出题
        </button>
      </PageTitle>
      {province && (
        <button className="link self-start" onClick={() => setParams({})}>
          {provinces.find((p) => p.code === province)?.name} · 清除考区筛选
          <X size={14} />
        </button>
      )}
      {taskId && (
        <section className="card stack">
          <div className="row justify-between">
            <h2 className="section-title">后台出题任务</h2>
            <button
              className="btn ghost"
              onClick={list}
              aria-label="隐藏出题进度"
              title="隐藏后可在任务中心查看"
            >
              <X size={16} />
            </button>
          </div>
          <TaskProgress
            id={taskId}
            onSuccess={(task) => {
              const id = Number(task.result?.quiz_id)
              if (id) {
                notify('已生成试卷草稿，请核对题目后发布')
                edit(id)
              } else reload()
            }}
          />
        </section>
      )}
      <section className="card min-w-0">
        <div className="row justify-between">
          <div className="teacher-tabs">
            {tabs.map(([id, label]) => (
              <button
                key={id}
                aria-pressed={status === id}
                onClick={() =>
                  setParams({
                    ...(province ? { province } : {}),
                    ...(id ? { status: id } : {}),
                    ...(taskId ? { task: taskId } : {}),
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>
          <div className="row">
            <Subjects all value={subject} change={setSubject} />
            <button
              className="teacher-action"
              onClick={() => setParams({ ...(status ? { status } : {}), create: 'import' })}
            >
              导入 JSON
            </button>
          </div>
        </div>
        {loading && !data ? (
          <Loading />
        ) : error ? (
          <ErrorNotice error={error} retry={reload} />
        ) : !data?.length ? (
          <Empty
            title="这里还没有试卷"
            description="可调整筛选，或通过 AI 出题、批量导入 CSV/MD、导入 JSON、手工创建来添加试卷。"
          />
        ) : (
          <ul className="teacher-list mt-2">
            {data.map((q) => (
              <li key={q.id} className="flex flex-wrap justify-between items-center gap-x-4 gap-y-3">
                <div className="flex-1 min-w-[min(230px,100%)]">
                  <div className="flex gap-2 items-start">
                    <button className="teacher-title" onClick={() => edit(q.id)}>
                      <MathText text={q.title} />
                    </button>
                    <Status status={q.status} />
                  </div>
                  <div className="text-xs muted mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                    {q.grade_hint && <span className="badge">{q.grade_hint}</span>}
                    {q.source_origin && <span className="badge teal">{q.source_origin}</span>}
                    <span>
                      {subjects[q.subject]} ·{' '}
                      {provinces.find((p) => p.code === q.province_code)?.name ?? q.province_code}
                    </span>
                    <span>{q.question_count} 道题</span>
                    <span>更新于 {localDate(q.updated_at)}</span>
                  </div>
                </div>
                <div className="teacher-actions">
                  {q.status === 'published' && (
                    <button className="btn ghost" onClick={() => navigate('/teacher/review?quiz=' + q.id)}>
                      <ClipboardCheck size={16} />
                      答卷
                    </button>
                  )}
                  <button className="btn" onClick={() => edit(q.id)}>
                    <Pencil size={15} />
                    编辑
                  </button>
                  <button
                    className="btn ghost"
                    title="删除试卷"
                    aria-label="删除试卷"
                    onClick={() => setRemove(q)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {create && (
        <CreateQuiz
          initial={create.id}
          close={list}
          queued={(task) => setParams({ ...(status ? { status } : {}), task }, { replace: true })}
          created={(id, createdStatus) => {
            notify(createdStatus === 'published' ? '试卷已导入并立即发布' : '试卷草稿已创建')
            setParams({ quiz: String(id), ...(status ? { status } : {}) }, { replace: true })
          }}
        />
      )}
      {remove && (
        <ConfirmDelete
          title="删除试卷"
          cancel={() => setRemove(undefined)}
          remove={async () => {
            await api.delete('/api/quizzes/' + remove.id)
            setRemove(undefined)
            notify('试卷已删除')
            reload()
          }}
        >
          确定删除《
          <MathText text={remove.title} />
          》吗？相关题目、学生答卷和错题记录都将被永久删除。
        </ConfirmDelete>
      )}
    </div>
  )
}
