import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  CircleCheck,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { ResourceList } from '../ResourcePreview'
import { TutorTrigger } from '../TutorPanel'
import type { RemediationRequest, ResourceSummaryOut } from '../types'
import { Empty, ErrorNotice, MathText, Loading, PageTitle, TaskProgress, useLoad, useWorkspace } from '../ui'
import {
  ChoiceList,
  dateLabel,
  Explanation,
  levels,
  subjects,
  SubjectFilter,
  useInitialSubject,
} from './Practice'
import type { Question } from './Practice'

type Entry = Pick<Question, 'stem' | 'options' | 'q_type' | 'difficulty' | 'knowledge_point'> & {
  wrong_id: number
  question_id: number
  wrong_count: number
  subject: string
  mastered: boolean
  last_wrong_at: string
  answer: string
  explanation: string
}
type Book = {
  total: number
  items: Entry[]
  recommended_resources: Pick<
    ResourceSummaryOut,
    'id' | 'title' | 'subject' | 'resource_type' | 'knowledge_tags' | 'description' | 'source_url' | 'source_origin'
  >[]
}

export default function WrongBook({ embedded = false }: { embedded?: boolean }) {
  const { user, notify, navigate } = useWorkspace()
  const [subject, setSubject] = useState(useInitialSubject())
  const [mastered, setMastered] = useState('')
  const [search, setSearch] = useState('')
  const [knowledge, setKnowledge] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const currentSelection = useRef(selected)
  const [saving, setSaving] = useState<number>()
  const [task, setTask] = useState('')
  const [pending, setPending] = useState(false)
  const [quiz, setQuiz] = useState<number>()
  const [error, setError] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setKnowledge(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    setSelected([])
  }, [subject, mastered, knowledge])
  useEffect(() => {
    currentSelection.current = selected
    setQuiz(undefined)
    setTask('')
    setPending(false)
    setError('')
  }, [selected])
  const {
    data,
    loading,
    error: loadError,
    reload,
  } = useLoad(
    async () =>
      (
        await api.get<Book>('/api/wrong-questions/my', {
          params: {
            subject: subject || undefined,
            knowledge_point: knowledge || undefined,
            mastered: mastered === '' ? undefined : mastered === 'true',
          },
        })
      ).data,
    [subject, mastered, knowledge, user.province_code],
  )

  async function toggle(item: Entry) {
    setSaving(item.wrong_id)
    try {
      await api.patch('/api/wrong-questions/' + item.wrong_id + '/mastered', { mastered: !item.mastered })
      if (mastered !== '')
        setSelected((ids) => ids.includes(item.wrong_id) ? ids.filter((id) => id !== item.wrong_id) : ids)
      notify(item.mastered ? '已移回待巩固' : '已标记掌握')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setSaving(undefined)
    }
  }
  async function remediate() {
    if (!selected.length || pending) return
    setPending(true)
    setQuiz(undefined)
    setTask('')
    setError('')
    try {
      const body: RemediationRequest = { wrong_question_ids: selected, province_code: user.province_code }
      const { data } = await api.post<{ task_id: string }>('/api/wrong-questions/remediate', body)
      // A filter change may have cleared the selection while the request was in flight.
      if (currentSelection.current === selected) setTask(data.task_id)
    } catch (e) {
      if (currentSelection.current !== selected) return
      setError(errorMessage(e))
      setPending(false)
    }
  }
  const filtered = !!(subject || knowledge || mastered)
  return (
    <div className="stack pb-24">
      {embedded ? (
        <div className="space-y-1">
          <h2
            className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink,#1B1A17)]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            错题本与巩固
          </h2>
          <p className="m-0 text-[13.5px] text-[var(--muted,#7B7263)]">
            回顾解题思路，勾选错题生成同知识点的变式练习。
          </p>
        </div>
      ) : (
        <PageTitle title="错题本与巩固" description="回顾解题思路，勾选错题生成同知识点的变式练习。" />
      )}
      <div className="row">
        <SubjectFilter value={subject} onChange={setSubject} />
        <select
          className="field practice-filter"
          value={mastered}
          aria-label="掌握情况"
          onChange={(e) => setMastered(e.target.value)}
        >
          <option value="">全部状态</option>
          <option value="false">待巩固</option>
          <option value="true">已掌握</option>
        </select>
        <label className="relative min-w-44 flex-1 sm:max-w-xs">
          <Search size={16} className="muted pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="搜索知识点"
            placeholder="搜索知识点"
            value={search}
            className="field w-full !pl-9"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        {filtered && (
          <button
            className="btn ghost"
            onClick={() => {
              setSubject('')
              setMastered('')
              setSearch('')
              setKnowledge('')
            }}
          >
            清除筛选
          </button>
        )}
        {data && <span className="muted ml-auto text-[13px]">共 {data.total} 道</span>}
      </div>
      {loadError && <ErrorNotice error={loadError} retry={reload} />}
      {loading && !data && <Loading />}
      {data &&
        (!data.total ? (
          <section className="card">
            <Empty
              title={filtered ? '没有符合筛选条件的错题' : '还没有错题'}
              description={
                filtered
                  ? '试试其他知识点，或清除筛选条件。'
                  : '完成在线测验或自适应练习后，答错的题目会自动收录到这里。'
              }
            />
            {!filtered && (
              <div className="flex justify-center pb-4">
                <button className="btn" onClick={() => navigate('/exams')}>
                  去测验
                  <ArrowRight size={16} />
                </button>
              </div>
            )}
          </section>
        ) : (
          <div className="practice-split pb-8">
            <div className="stack min-w-0">
              {data.items.map((item, i) => {
                const id = item.wrong_id,
                  checked = selected.includes(id)
                return (
                  <article className={'card stack wrong-entry' + (checked ? ' selected' : '')} key={id}>
                    <div className="row justify-between">
                      <label className="flex min-w-0 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 shrink-0 accent-[var(--blue)]"
                          aria-label={'选择第 ' + (i + 1) + ' 道错题'}
                          checked={checked}
                          disabled={pending || (!checked && selected.length >= 10)}
                          onChange={() =>
                            setSelected(checked ? selected.filter((v) => v !== id) : [...selected, id])
                          }
                        />
                        <strong>{subjects[item.subject]}</strong>
                        <span className="badge blue">
                          <MathText text={item.knowledge_point} />
                        </span>
                        <span className="muted text-[13px]">{levels[item.difficulty]}</span>
                      </label>
                      <span className={item.mastered ? 'badge teal' : 'badge rose'}>
                        {item.mastered ? (
                          <>
                            <CircleCheck size={14} />
                            已掌握
                          </>
                        ) : (
                          '答错 ' + item.wrong_count + ' 次'
                        )}
                      </span>
                    </div>
                    <MathText text={item.stem} className="stem" />
                    {item.q_type === 'mcq' && <ChoiceList options={item.options} />}
                    <details className="wrong-details">
                      <summary>
                        <ChevronDown size={16} /> 答案与解析
                      </summary>
                      <Explanation answer={item.answer} explanation={item.explanation} />
                    </details>
                    <div className="row justify-between border-t pt-4">
                      <span className="muted text-xs">
                        {item.mastered && '答错 ' + item.wrong_count + ' 次 · '}最近错答{' '}
                        {dateLabel(item.last_wrong_at)}
                      </span>
                      <div className="row gap-2">
                        <TutorTrigger
                          questionId={item.question_id}
                          stem={item.stem}
                          knowledgePoint={item.knowledge_point}
                        />
                        <button
                          className="btn"
                          disabled={saving !== undefined || pending}
                          onClick={() => toggle(item)}
                        >
                          {item.mastered ? (
                            <>
                              <RotateCcw size={15} />
                              移回待巩固
                            </>
                          ) : (
                            <>
                              <Check size={15} />
                              标记已掌握
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
            <aside className="card practice-rail">
              <h2 className="section-title mb-3 flex items-center gap-2">
                <BookOpen size={18} />
                薄弱知识点推荐
              </h2>
              {data.recommended_resources.length ? (
                <ResourceList items={data.recommended_resources} />
              ) : (
                <p className="muted py-2 text-[13px] leading-6">
                  当前错题暂无匹配资料，可到知识库查找相关内容。
                </p>
              )}
            </aside>
          </div>
        ))}
      {(!!data?.total || task || error || pending) && (
        <section className="card wrong-bar !bottom-[72px] md:!bottom-3">
          {task && (
            <TaskProgress
              id={task}
              onFailure={() => setPending(false)}
              onSuccess={(result) => {
                setPending(false)
                const id = Number(result.result?.quiz_id)
                if (id) setQuiz(id)
                else setError('未获取到巩固试卷编号，请重新生成。')
              }}
            />
          )}
          {error && <ErrorNotice error={error} />}
          <div className="row justify-between">
            <div className="row">
              <span>
                已选 <strong className="text-[var(--blue)]">{selected.length}</strong> / 10 题
              </span>
              {!!selected.length && !pending && (
                <button className="muted text-[13px]" onClick={() => setSelected([])}>
                  清空
                </button>
              )}
              {pending && task && (
                <button
                  className="link"
                  onClick={() => {
                    setTask('')
                    setPending(false)
                    setSelected([])
                    notify('已转入后台生成，可在任务中心进入巩固测验。')
                  }}
                >
                  转到后台
                </button>
              )}
            </div>
            {quiz ? (
              <div className="row">
                <button
                  className="btn"
                  onClick={() => {
                    setTask('')
                    setQuiz(undefined)
                  }}
                >
                  重新选择
                </button>
                <button
                  className="btn primary"
                  onClick={() => navigate('/exams/take/' + quiz + '?mode=remediation')}
                >
                  立即进入巩固测验
                  <ArrowRight size={16} />
                </button>
              </div>
            ) : (
              <button
                className="btn primary"
                disabled={!selected.length || pending || loading || !!loadError || saving !== undefined}
                onClick={remediate}
              >
                <Sparkles size={16} />
                {pending ? '正在生成巩固题' : '针对已选错题生成变式巩固题'}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
