import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Atom,
  BookOpen,
  BookOpenText,
  ChevronDown,
  ExternalLink,
  FlaskConical,
  Globe2,
  GraduationCap,
  Layers,
  Network,
  Search,
  Sigma,
  Sparkles,
  X,
} from 'lucide-react'
import { api } from '../api'
import { ResourceList } from '../ResourcePreview'
import type { ResourceSummaryOut } from '../types'
import {
  Empty,
  ErrorNotice,
  Loading,
  MathText,
  PageTitle,
  ProvinceOptions,
  useLoad,
  useWorkspace,
} from '../ui'
import { ChoiceList, levels, subjects, SubjectFilter, type Question } from './Practice'
import { getOverview } from './curriculum'

type Point = {
  subject: string
  knowledge_point: string
  question_count: number
  difficulties: number[]
  resource_count: number
}
type BankQuestion = Question & { subject: string; province_code: string; quiz_title: string }
type OpenDirectoryItem = {
  id: string
  title: string
  platform: string
  category: string
  resource_type: string
  subject: string
  province_code: string
  knowledge_tags: string[]
  description: string
  source_url: string
  usage_tip: string
}
type Filters = { subject: string; province: string; topic: string }
type Update = (changes: Record<string, string>) => void
const kinds = { lecture: '讲义', exam_paper: '历年卷', homework: '作业', blog: '博客', video: '视频' }
const icons = { math: Sigma, physics: Atom, chemistry: FlaskConical }
const validTabs = new Set(['curriculum', 'directory', 'resources', 'bank'])

export default function Knowledge({
  embedded = false,
  forcedTab,
}: {
  embedded?: boolean
  forcedTab?: string
}) {
  const { user, provinces } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const topic = params.get('topic') || ''
  const rawTab = forcedTab ?? (embedded ? params.get('section') || '' : params.get('tab') || '')
  const activeTab = validTabs.has(rawTab) ? rawTab : topic ? 'bank' : 'curriculum'
  const subject = params.get('subject') || ''
  const province = params.get('province') || (embedded ? 'ALL' : user.province_code)
  const filters = { subject, province, topic }
  const update: Update = (changes) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      const targetKey = embedded && key === 'tab' ? 'section' : key
      if (value) next.set(targetKey, value)
      else next.delete(targetKey)
    }
    setParams(next)
  }
  const tabs = [
    { value: 'curriculum', label: '教材章节树', Icon: Layers },
    { value: 'directory', label: '权威公开资源库', Icon: Globe2 },
    { value: 'resources', label: '本校资料与视频博客', Icon: BookOpenText },
    { value: 'bank', label: '知识点图谱与全题库', Icon: Network },
  ]
  return (
    <div className="stack">
      <PageTitle
        as={embedded ? 'h2' : 'h1'}
        title={embedded ? tabs.find((t) => t.value === activeTab)?.label || '学习资源' : '知识库与资源中心'}
        description={embedded ? undefined : '查看教材章节、公开课、本校资料和题库。'}
      >
        <SubjectFilter value={subject} onChange={(value) => update({ subject: value, topic: '' })} />
        {activeTab !== 'curriculum' && (
          <select
            className="field max-w-[48vw]"
            aria-label="考区"
            value={province}
            onChange={(e) => update({ province: e.target.value, topic: '' })}
          >
            <ProvinceOptions provinces={provinces} allValue="ALL" allLabel="全部考区" />
          </select>
        )}
      </PageTitle>
      {!embedded && (
        <nav aria-label="知识库栏目" className="flex gap-5 overflow-x-auto border-b border-line sm:gap-8">
          {tabs.map(({ value, label, Icon }) => {
            const active = activeTab === value
            return (
              <button
                key={value}
                aria-current={active ? 'page' : undefined}
                className={
                  'flex shrink-0 items-center gap-2 border-b-2 pb-3 text-[13px] font-medium sm:text-[15px] ' +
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
      )}
      {activeTab === 'curriculum' && <CurriculumTree subject={subject} update={update} />}
      {activeTab === 'directory' && <OpenDirectory subject={subject} province={province} />}
      {activeTab === 'resources' && <Materials {...filters} update={update} />}
      {activeTab === 'bank' && <QuestionBank {...filters} update={update} />}
    </div>
  )
}

function CurriculumTree({ subject, update }: { subject: string; update: Update }) {
  const { navigate } = useWorkspace()
  const [grade, setGrade] = useState('')
  const overview = useLoad(getOverview, [])

  const grouped = useMemo(() => {
    const rows = (overview.data?.chapters ?? []).filter(
      (ch) => (!subject || ch.subject === subject) && (!grade || ch.grade_hint === grade),
    )
    const map = new Map<string, typeof rows>()
    for (const ch of rows) {
      const key = `${subjects[ch.subject]} · ${ch.book_name}`
      const arr = map.get(key) ?? []
      arr.push(ch)
      map.set(key, arr)
    }
    return Array.from(map.entries())
  }, [overview.data, grade, subject])

  return (
    <div className="stack">
      <div className="card row justify-between">
        <div className="row">
          <GraduationCap size={18} className="text-brand" />
          <span className="font-medium">按年级筛选教材册次</span>
          <div className="subjects" role="group" aria-label="年级筛选">
            {['', '高一', '高二', '高三'].map((g) => (
              <button key={g} type="button" aria-pressed={grade === g} onClick={() => setGrade(g)}>
                {g || '全部年级'}
              </button>
            ))}
          </div>
        </div>
        {overview.data && (
          <span className="muted text-xs tabular-nums">
            当前显示 {grouped.reduce((count, [, rows]) => count + rows.length, 0)} 章 · 全库{' '}
            {overview.data.total_pool_questions} 题 · 全库 {overview.data.total_published_quizzes} 套专题卷
          </span>
        )}
      </div>

      {overview.loading && !overview.data && <Loading />}
      <ErrorNotice error={overview.error} retry={overview.reload} />
      {overview.data && !grouped.length && (
        <div className="card">
          <Empty title="当前筛选下暂无章节" description="请切换学科或年级查看完整新课标体系。" />
        </div>
      )}

      {grouped.map(([bookTitle, chapters]) => (
        <section key={bookTitle} className="card stack">
          <div className="row justify-between border-b border-line pb-3">
            <h2 className="section-title flex items-center gap-2">
              <BookOpen size={17} className="text-mastery" />
              {bookTitle}
            </h2>
            <span className="muted text-xs">{chapters.length} 个核心章节</span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {chapters.map((ch) => (
              <article
                key={ch.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-paper p-4"
              >
                <div className="space-y-2.5">
                  <div className="row justify-between text-xs">
                    <span className="badge blue">
                      第 {ch.chapter_no} 章 · {ch.grade_hint}
                    </span>
                    <span className="badge">{ch.gaokao_weight}</span>
                  </div>
                  <h3 className="text-base font-semibold text-ink">{ch.title}</h3>
                  <p className="muted text-xs leading-6">
                    <MathText text={ch.exam_tips} />
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {ch.key_points.map((kp) => (
                      <button
                        key={kp}
                        type="button"
                        title="点击查看该知识点题目"
                        className="badge hover:bg-blue-50 hover:text-brand"
                        onClick={() => update({ tab: 'bank', subject: ch.subject, topic: kp })}
                      >
                        <MathText text={kp} />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2 border-t border-line pt-3">
                  <div className="row justify-between text-xs tabular-nums">
                    <span className="muted">
                      题库 {ch.question_count} 题 · 关联资料 {ch.resource_count} 份
                    </span>
                    <span className="font-medium text-ink">
                      {ch.mastery_pct !== null ? `掌握率 ${ch.mastery_pct}%` : '尚未作答'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ch.quizzes.map((qz) => (
                      <button
                        key={qz.id}
                        type="button"
                        title={qz.title}
                        className="btn primary text-xs !min-h-8 !py-1"
                        onClick={() => navigate('/exams/take/' + qz.id)}
                      >
                        <span className="max-w-[200px] truncate">
                          <MathText text={qz.title} />
                        </span>
                        <ArrowRight size={13} />
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn text-xs !min-h-8 !py-1"
                      onClick={() => navigate('/adaptive?subject=' + ch.subject)}
                    >
                      自适应刷题
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function OpenDirectory({ subject, province }: { subject: string; province: string }) {
  const { provinces } = useWorkspace()
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const categories = ['', '官方教材', '官方同步课', '名师专题视频', '历年真题库', '知识博客']

  const dir = useLoad(
    async () =>
      (
        await api.get<OpenDirectoryItem[]>('/api/resources/open-directory', {
          params: {
            subject: subject || undefined,
            province_code: province === 'ALL' ? undefined : province,
            category: category || undefined,
            q: search || undefined,
          },
        })
      ).data,
    [subject, province, category, search],
  )

  return (
    <div className="stack">
      <section className="card space-y-4">
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-ink">
          <strong className="flex items-center gap-1.5 text-brand">
            <Sparkles size={16} />
            资料与真题四大可溯源获取通道
          </strong>
          <p className="muted mt-1 text-xs leading-6">
            ① 本页直达国家中小学智慧教育平台、人教社、B 站名师公开课与公开真题检索，学生可直接跳转学习；②
            如需将网页文章、成套真题导入本校题库或按考纲生成专属讲义，可右上角切换至「教师角色」，在教学资源库与试卷工坊中使用网页一键抓取、CSV/Markdown
            批量建卷及 AI 专题讲义生成。
          </p>
        </div>

        <form
          className="row"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            setSearch(query.trim())
          }}
        >
          <div className="subjects" role="group" aria-label="资源分类">
            {categories.map((c) => (
              <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}>
                {c || '全部来源'}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="field min-w-[200px] flex-1"
            aria-label="搜索权威公开资源"
            placeholder="搜索平台、名师、专题或考点…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (!e.target.value) setSearch('')
            }}
          />
          <button className="btn primary">
            <Search size={15} />
            搜索
          </button>
        </form>
      </section>

      {dir.loading && !dir.data && <Loading />}
      <ErrorNotice error={dir.error} retry={dir.reload} />
      {dir.data && !dir.data.length && (
        <div className="card">
          <Empty title="没有匹配的公开资源" description="试试切换学科、类别或选择全部考区。" />
        </div>
      )}

      {dir.data && dir.data.length > 0 && (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {dir.data.map((item) => (
            <article key={item.id} className="card flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="row justify-between gap-2">
                  <div className="row gap-1.5">
                    <span className="badge teal">{item.platform}</span>
                    <span className="badge blue">{item.category}</span>
                    <span className="badge">{subjects[item.subject] ?? item.subject}</span>
                  </div>
                  <span className="muted text-xs">
                    {item.province_code === 'ALL'
                      ? '全国通用'
                      : provinces.find((p) => p.code === item.province_code)?.name.split(/[（(]/)[0] ||
                        item.province_code}
                  </span>
                </div>
                <h3 className="text-base font-semibold leading-snug text-ink">
                  <MathText text={item.title} />
                </h3>
                <p className="muted text-xs leading-6">
                  <MathText text={item.description} />
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {item.knowledge_tags.map((t) => (
                    <span key={t} className="badge">
                      <MathText text={t} />
                    </span>
                  ))}
                </div>
                <p className="rounded-lg bg-paper px-3 py-2 text-xs leading-5 text-ink">
                  <strong>使用建议：</strong>
                  <MathText text={item.usage_tip} />
                </p>
              </div>
              <div className="row justify-end border-t border-line pt-3">
                {/^https?:\/\//i.test(item.source_url) && (
                  <a className="btn primary" href={item.source_url} target="_blank" rel="noopener noreferrer">
                    前往原站学习
                    <ExternalLink size={15} />
                  </a>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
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
            province_code: province === 'ALL' ? undefined : province,
            knowledge_point: topic || undefined,
            difficulty: difficulty ? Number(difficulty) : undefined,
            q_type: type || undefined,
          },
        })
      ).data,
    [subject, province, topic, difficulty, type],
  )
  const selected = points.data?.find(
    (p) => p.knowledge_point === topic && (!subject || p.subject === subject),
  )
  const results = questions.data?.filter((q) => {
    if (!topic) return true
    if (selected && selected.question_count > 0) return q.knowledge_point.trim() === topic
    return q.knowledge_point.toLowerCase().includes(topic.toLowerCase())
  })
  function openPoint(point: Point, resource = false) {
    setDifficulty('')
    setType('')
    update({
      subject: point.subject,
      topic: point.knowledge_point,
      tab: resource || !point.question_count ? 'resources' : 'bank',
    })
  }
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(255px,27%)_minmax(0,1fr)]">
      <aside className="card max-h-72 overflow-y-auto lg:sticky lg:top-[82px] lg:max-h-[calc(100dvh-106px)]">
        <div className="row mb-3 justify-between">
          <h2 className="section-title">知识点图谱</h2>
          {(topic || subject) && (
            <button className="link" onClick={() => update({ tab: 'bank', topic: '', subject: '' })}>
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
                      <span className="shrink-0 text-xs tabular-nums text-muted">
                        {point.question_count} 题
                      </span>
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
              <Topic text={topic} clear={() => update({ tab: 'bank', topic: '' })} />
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
  const [limit, setLimit] = useState(10)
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
        <button className="btn self-center" onClick={() => setLimit(limit + 10)}>
          查看更多题目（剩余 {items.length - limit} 题）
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
            province_code: province === 'ALL' ? undefined : province,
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
      <div className="row mb-2 justify-between">
        <div className="row">
          <h2 className="section-title">本校资料与视频博客</h2>
          {topic && <Topic text={topic} clear={() => update({ tab: 'resources', topic: '' })} />}
          {data && <span className="muted text-sm">共 {data.length} 份</span>}
        </div>
        <button type="button" className="link text-xs" onClick={() => update({ tab: 'directory' })}>
          前往权威公开资源库找更多资料
          <ArrowRight size={13} />
        </button>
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
