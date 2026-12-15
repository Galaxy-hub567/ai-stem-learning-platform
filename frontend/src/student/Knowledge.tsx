import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Atom,
  BookOpenText,
  ChevronDown,
  FlaskConical,
  Network,
  Search,
  Sigma,
  X,
} from 'lucide-react'
import { api } from '../api'
import { ResourceList } from '../ResourcePreview'
import type { ResourceSummaryOut } from '../types'
import { Empty, ErrorNotice, Loading, MathText, PageTitle, useLoad, useWorkspace } from '../ui'
import { ChoiceList, levels, subjects, SubjectFilter, type Question } from './Practice'

type Point = {
  subject: string
  knowledge_point: string
  question_count: number
  difficulties: number[]
  resource_count: number
}
type BankQuestion = Question & { subject: string; province_code: string; quiz_title: string }
type Filters = { subject: string; province: string; topic: string }
type Update = (changes: Record<string, string>) => void
const kinds = { lecture: '讲义', exam_paper: '历年卷', homework: '作业', blog: '博客', video: '视频' }
const icons = { math: Sigma, physics: Atom, chemistry: FlaskConical }

export default function Knowledge() {
  const { user, provinces } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const resources = params.get('tab') === 'resources'
  const subject = params.get('subject') || ''
  const province = params.get('province') || user.province_code
  const topic = params.get('topic') || ''
  const filters = { subject, province, topic }
  const update: Update = (changes) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next)
  }
  const tabs = [
    { value: '', label: '知识点图谱与题库', Icon: Network },
    { value: 'resources', label: '学习资料与视频博客', Icon: BookOpenText },
  ]
  return (
    <div className="stack">
      <PageTitle title="知识库与资源">
        <SubjectFilter value={subject} onChange={(value) => update({ subject: value, topic: '' })} />
        <select
          className="field max-w-[48vw]"
          aria-label="考区"
          value={province}
          onChange={(e) => update({ province: e.target.value, topic: '' })}
        >
          <option value="ALL">全部考区</option>
          {provinces
            .filter((p) => p.code !== 'ALL')
            .map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
        </select>
      </PageTitle>
      <nav aria-label="知识库栏目" className="flex gap-5 border-b border-line sm:gap-8">
        {tabs.map(({ value, label, Icon }) => {
          const active = resources === Boolean(value)
          return (
            <button
              key={value}
              aria-current={active ? 'page' : undefined}
              className={
                'flex items-center gap-2 border-b-2 pb-3 text-[13px] font-medium sm:text-[15px] ' +
                (active ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink')
              }
              onClick={() => {
                if (!active) update({ tab: value, topic: '' })
              }}
            >
              <Icon className="hidden sm:block" size={17} />
              {label}
            </button>
          )
        })}
      </nav>
      {resources ? <Materials {...filters} update={update} /> : <QuestionBank {...filters} update={update} />}
    </div>
  )
}

function QuestionBank({ subject, province, topic, update }: Filters & { update: Update }) {
  const [difficulty, setDifficulty] = useState('')
  const [type, setType] = useState('')
  const { navigate, provinces } = useWorkspace()
  const points = useLoad(
    async () =>
      (
        await api.get<Point[]>('/api/knowledge-points', {
          params: { subject: subject || undefined, province_code: province },
        })
      ).data,
    [subject, province],
  )
  const questions = useLoad(
    async () =>
      (
        await api.get<BankQuestion[]>('/api/questions', {
          params: {
            subject: subject || undefined,
            province_code: province,
            knowledge_point: topic || undefined,
            difficulty: difficulty ? Number(difficulty) : undefined,
            q_type: type || undefined,
          },
        })
      ).data,
    [subject, province, topic, difficulty, type],
  )
  const selected = points.data?.find((p) => p.knowledge_point === topic && p.subject === subject)
  const results = questions.data?.filter((q) => !topic || q.knowledge_point.trim() === topic)
  function openPoint(point: Point, resource = false) {
    setDifficulty('')
    setType('')
    update({
      subject: point.subject,
      topic: point.knowledge_point,
      tab: resource || !point.question_count ? 'resources' : '',
    })
  }
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(245px,27%)_minmax(0,1fr)]">
      <aside className="card max-h-72 overflow-y-auto lg:sticky lg:top-[82px] lg:max-h-[calc(100dvh-106px)]">
        <div className="row mb-3 justify-between">
          <h2 className="section-title">知识点图谱</h2>
          {(topic || subject) && (
            <button className="link" onClick={() => update({ topic: '', subject: '' })}>
              查看全部
            </button>
          )}
        </div>
        {points.loading && !points.data && <Loading />}
        <ErrorNotice error={points.error} retry={points.reload} />
        {points.data?.length === 0 && <Empty title="暂无知识点" description="可切换到全部考区查看。" />}
        {Object.entries(icons).map(([key, Icon]) => {
          const group = points.data?.filter((p) => p.subject === key)
          if (!group?.length) return null
          return (
            <div className="mt-5" key={key}>
              <h3 className="flex items-center gap-2">
                <Icon size={17} className="text-mastery" />
                {subjects[key]}
              </h3>
              <div className="ml-2 mt-2 space-y-1 border-l border-line pl-3">
                {group.map((point) => (
                  <button
                    key={point.knowledge_point}
                    aria-pressed={selected === point}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left hover:bg-paper aria-pressed:bg-blue-50 aria-pressed:text-brand"
                    onClick={() => openPoint(point)}
                  >
                    <MathText text={point.knowledge_point} />
                    {point.question_count === 0 ? (
                      <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-mastery">
                        <BookOpenText size={13} aria-hidden="true" />
                        仅资料 {point.resource_count} 份
                      </span>
                    ) : (
                      <span className="shrink-0 text-xs tabular-nums text-muted">{point.question_count} 题</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </aside>
      <section className="stack">
        <div className="row justify-between">
          <div className="row">
            {topic ? (
              <Topic text={topic} clear={() => update({ topic: '' })} />
            ) : (
              <h2 className="section-title">全部题目</h2>
            )}
            {results && <span className="muted text-sm">共 {results.length} 题</span>}
            {selected && selected.resource_count > 0 && (
              <button className="link" onClick={() => openPoint(selected, true)}>
                相关资料 {selected.resource_count} 份<ArrowRight size={15} />
              </button>
            )}
          </div>
          <div className="row">
            <select
              className="field"
              aria-label="难度"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
            >
              <option value="">全部难度</option>
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {levels[n]} Level {n}
                </option>
              ))}
            </select>
            <select
              className="field"
              aria-label="题型"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="">全部题型</option>
              <option value="mcq">选择题</option>
              <option value="short">简答题</option>
            </select>
          </div>
        </div>
        {questions.loading && !questions.data && <Loading />}
        <ErrorNotice error={questions.error} retry={questions.reload} />
        {results?.length === 0 && (
          <div className="card">
            <Empty title="没有符合条件的题目" description="换个知识点，或放宽难度和题型限制。" />
          </div>
        )}
        {results && (
          <QuestionList
            key={[subject, province, topic, difficulty, type].join('|')}
            items={results}
            region={(code) =>
              code === 'ALL' ? '全国通用' : provinces.find((p) => p.code === code)?.name || code
            }
            start={(id) => navigate('/exams/take/' + id)}
          />
        )}
      </section>
    </div>
  )
}

function QuestionList({
  items,
  region,
  start,
}: {
  items: BankQuestion[]
  region: (code: string) => string
  start: (id: number) => void
}) {
  const [limit, setLimit] = useState(8)
  return (
    <>
      {items.slice(0, limit).map((q) => (
        <article key={q.id} className="card space-y-4">
          <div className="row gap-2 text-[13px]">
            <span className="badge blue">{subjects[q.subject]}</span>
            <span className="badge">
              <MathText text={q.knowledge_point} />
            </span>
            <span className="muted">
              {q.q_type === 'mcq' ? '选择题' : '简答题'} · {levels[q.difficulty]} · {q.max_score} 分
            </span>
          </div>
          <MathText text={q.stem} className="stem block" />
          {q.q_type === 'mcq' && <ChoiceList options={q.options} />}
          <footer className="row justify-between border-t border-line pt-4">
            <span className="muted min-w-0 text-[13px]">
              {region(q.province_code)} · <MathText text={q.quiz_title} />
            </span>
            <button className="link shrink-0" onClick={() => start(q.quiz_id)}>
              进入原卷作答
              <ArrowRight size={15} />
            </button>
          </footer>
        </article>
      ))}
      {limit < items.length && (
        <button className="btn self-center" onClick={() => setLimit(limit + 8)}>
          查看更多题目
          <ChevronDown />
        </button>
      )}
    </>
  )
}

function Topic({ text, clear }: { text: string; clear: () => void }) {
  return (
    <button className="badge blue" title="清除知识点筛选" onClick={clear}>
      <MathText text={text} />
      <X size={14} />
    </button>
  )
}

function Materials({ subject, province, topic, update }: Filters & { update: Update }) {
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const { data, loading, error, reload } = useLoad(
    async () =>
      (
        await api.get<ResourceSummaryOut[]>('/api/resources', {
          params: {
            subject: subject || undefined,
            province_code: province,
            resource_type: kind || undefined,
            knowledge_tag: topic || undefined,
            q: search || undefined,
          },
        })
      ).data,
    [subject, province, kind, topic, search],
  )
  return (
    <section className="card">
      <form
        className="row mb-5"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          setSearch(query.trim())
        }}
      >
        <select
          className="field"
          aria-label="资料类型"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">全部类型</option>
          {Object.entries(kinds).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={query}
          aria-label="搜索学习资料"
          placeholder="搜索资料标题、简介或知识点"
          className="field min-w-[155px] flex-1"
          onChange={(e) => {
            setQuery(e.target.value)
            if (!e.target.value) setSearch('')
          }}
        />
        <button className="btn primary">
          <Search />
          搜索
        </button>
      </form>
      <div className="row mb-2">
        <h2 className="section-title">学习资料</h2>
        {topic && <Topic text={topic} clear={() => update({ topic: '' })} />}
        {data && <span className="muted text-sm">共 {data.length} 份</span>}
      </div>
      {loading && !data && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {data &&
        (data.length ? (
          <ResourceList items={data} />
        ) : (
          <Empty title="没有匹配的学习资料" description="试试其他关键词，或切换至全部考区。" />
        ))}
    </section>
  )
}
