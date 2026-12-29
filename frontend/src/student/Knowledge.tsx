import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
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
  PencilLine,
  X,
} from 'lucide-react'
import { api } from '../api'
import {
  FolioTabs,
  ScrollArea,
  SearchCombobox,
  SegmentedControl,
  SelectField,
  TactileButton,
  type FolioTabItem,
  type SearchComboboxOption,
  type SelectFieldOption,
} from '../design'
import { ResourceList } from '../ResourcePreview'
import type { ProvinceOut, ResourceSummaryOut } from '../types'
import { FolioFigure } from '../design/FolioFigure'
import { Empty, ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'
import { getOverview } from './curriculum'
import { ChoiceList, levels, subjects, type Question } from './Practice'

type KnowledgeSection = 'curriculum' | 'directory' | 'resources' | 'bank'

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

const KNOWN_REGIONS = ['新课标 I 卷', '新课标 II 卷', '自主命题'] as const

const KINDS: Record<string, string> = {
  lecture: '讲义',
  exam_paper: '历年卷',
  homework: '作业',
  blog: '博客',
  video: '视频',
}

const ICONS = { math: Sigma, physics: Atom, chemistry: FlaskConical }

const SUBJECT_DOT: Record<string, string> = {
  math: 'var(--indigo)',
  physics: 'var(--emerald)',
  chemistry: 'var(--brass)',
}

const VALID_SECTIONS = new Set<KnowledgeSection>(['curriculum', 'directory', 'resources', 'bank'])

const SUBJECT_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '', label: '全部学科' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

const GRADE_SEGMENTS = [
  { value: '', label: '全部年级' },
  { value: '高一', label: '高一' },
  { value: '高二', label: '高二' },
  { value: '高三', label: '高三' },
]

const DIFFICULTY_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '', label: '全部难度' },
  { value: '1', label: '基础 · Level 1' },
  { value: '2', label: '中档 · Level 2' },
  { value: '3', label: '压轴 · Level 3' },
]

const QTYPE_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '', label: '全部题型' },
  { value: 'mcq', label: '选择题' },
  { value: 'short', label: '简答题' },
]

const MATERIAL_KIND_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '', label: '全部类型' },
  ...Object.entries(KINDS).map(([value, label]) => ({ value, label })),
]

const DIRECTORY_CATEGORIES = [
  { value: '', label: '全部来源' },
  { value: '官方教材', label: '官方教材' },
  { value: '官方同步课', label: '官方同步课' },
  { value: '名师专题视频', label: '名师专题视频' },
  { value: '历年真题库', label: '历年真题库' },
  { value: '知识博客', label: '知识博客' },
]

const SECTION_TABS: ReadonlyArray<FolioTabItem<KnowledgeSection>> = [
  { id: 'curriculum', label: '考纲教材体系', icon: <Layers size={15} /> },
  { id: 'directory', label: '权威公开资源', icon: <Globe2 size={15} /> },
  { id: 'resources', label: '本校共享资料', icon: <BookOpenText size={15} /> },
  { id: 'bank', label: '全量题库', icon: <Network size={15} /> },
]

function isSection(value: string): value is KnowledgeSection {
  return VALID_SECTIONS.has(value as KnowledgeSection)
}

function buildProvinceOptions(provinces: ProvinceOut[]): SearchComboboxOption[] {
  const nonAll = provinces.filter((p) => p.code !== 'ALL')
  const matched = new Set<string>()
  const options: SearchComboboxOption[] = [
    {
      value: 'ALL',
      label: '全部考区',
      hint: '不限省份与卷型',
      keywords: ['全国', '全部', 'all', '通用'],
    },
  ]

  for (const region of KNOWN_REGIONS) {
    for (const p of nonAll.filter((item) => item.exam_region === region)) {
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
  const rawSection = forcedTab ?? (params.get('section') || params.get('tab') || '')
  const activeSection: KnowledgeSection = isSection(rawSection)
    ? rawSection
    : topic
      ? 'bank'
      : 'curriculum'
  const subject = params.get('subject') || ''
  const province = params.get('province') || (embedded ? 'ALL' : user.province_code)
  const filters: Filters = { subject, province, topic }

  const provinceOptions = useMemo(() => buildProvinceOptions(provinces), [provinces])

  const update: Update = (changes) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (key === 'section' || key === 'tab') {
        if (value) next.set('section', value)
        else next.delete('section')
        if (embedded) {
          if (value && ['directory', 'resources', 'bank'].includes(value)) {
            next.set('tab', value)
          }
        } else {
          // Use ?section= exclusively in standalone Knowledge so it never fights with MyStudyHub's ?tab=
          next.delete('tab')
        }
      } else if (value) {
        next.set(key, value)
      } else {
        next.delete(key)
      }
    }
    setParams(next)
  }

  const embeddedTitle =
    SECTION_TABS.find((t) => t.id === activeSection)?.label || '公开资源与题库'

  return (
    <div className={embedded ? 'folio-catalogue space-y-5' : 'folio-catalogue mx-auto max-w-6xl space-y-6 pb-14'}>
      {embedded ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
          <h2
            className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink)]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            {embeddedTitle}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              value={subject}
              onChange={(value) => update({ subject: value, topic: '' })}
              options={SUBJECT_OPTIONS}
              ariaLabel="学科筛选"
              size="sm"
              className="w-[116px] sm:w-[126px]"
            />
            {activeSection !== 'curriculum' && (
              <SearchCombobox
                value={province}
                onChange={(value) => update({ province: value, topic: '' })}
                options={provinceOptions}
                ariaLabel="考区筛选"
                placeholder="全部考区"
                searchPlaceholder="搜索省份或卷型…"
                emptyText="未找到对应考区"
                size="sm"
                className="w-[152px] sm:w-[186px]"
              />
            )}
          </div>
        </header>
      ) : (
        <header className="space-y-4 border-b border-[var(--line)] pb-5 pt-1">
          <div className="flex items-center justify-between gap-4">
            <div className="orrery-section-num">探索 · 公共知识库</div>
            <Link
              to="/explore"
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--indigo)]"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              探索
            </Link>
          </div>

          <div className="folio-heading">
            <FolioFigure instrument="orrery" />
            <div className="max-w-2xl space-y-1.5">
              <h1
                className="m-0 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] sm:text-[30px]"
                style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
              >
                公共知识库
              </h1>
              <p className="m-0 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                从课本章节找到考点，查看对应的例题和讲义。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                value={subject}
                onChange={(value) => update({ subject: value, topic: '' })}
                options={SUBJECT_OPTIONS}
                ariaLabel="学科筛选"
                size="sm"
                className="w-[116px] sm:w-[126px]"
              />
              {activeSection !== 'curriculum' && (
                <SearchCombobox
                  value={province}
                  onChange={(value) => update({ province: value, topic: '' })}
                  options={provinceOptions}
                  ariaLabel="考区筛选"
                  placeholder="全部考区"
                  searchPlaceholder="搜索省份或卷型…"
                  emptyText="未找到对应考区"
                  size="sm"
                  className="w-[158px] sm:w-[192px]"
                />
              )}
            </div>
          </div>
        </header>
      )}

      {!embedded && (
        <div
          className="overflow-x-auto orrery-no-scrollbar"
          data-scroll-area="true"
        >
          <FolioTabs
            items={SECTION_TABS}
            value={activeSection}
            onChange={(nextSection) => update({ section: nextSection, topic: '' })}
            variant="underline"
            accent="vermilion"
            size="md"
            ariaLabel="知识库栏目"
            className="w-full min-w-max"
          />
        </div>
      )}

      {activeSection === 'curriculum' && <CurriculumTree subject={subject} update={update} />}
      {activeSection === 'directory' && <OpenDirectory subject={subject} province={province} />}
      {activeSection === 'resources' && <Materials {...filters} update={update} />}
      {activeSection === 'bank' && <QuestionBank {...filters} update={update} />}
    </div>
  )
}

function CurriculumTree({ subject, update }: { subject: string; update: Update }) {
  const { navigate } = useWorkspace()
  const [grade, setGrade] = useState('')
  const [query, setQuery] = useState('')
  const overview = useLoad(getOverview, [])

  const grouped = useMemo(() => {
    const rows = (overview.data?.chapters ?? []).filter(
      (ch) => (!subject || ch.subject === subject) && (!grade || ch.grade_hint === grade)
        && [ch.title, ch.book_name, ...ch.key_points].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    )
    const map = new Map<string, typeof rows>()
    for (const ch of rows) {
      const key = `${subjects[ch.subject]} · ${ch.book_name}`
      const arr = map.get(key) ?? []
      arr.push(ch)
      map.set(key, arr)
    }
    return Array.from(map.entries())
  }, [overview.data, grade, subject, query])

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--ink-2)]">
            <GraduationCap size={16} className="text-[var(--indigo)]" aria-hidden="true" />
            年级册次
          </span>
          <SegmentedControl
            options={GRADE_SEGMENTS}
            value={grade}
            onChange={setGrade}
            size="sm"
            tone="indigo"
            ariaLabel="按年级筛选教材册次"
          />
        </div>
        <div className="folio-search"><input type="search" className="field" aria-label="搜索考纲章节" placeholder="章节、教材或知识点" value={query} onChange={e=>setQuery(e.target.value)}/></div>
        {overview.data && (
          <span role="status" className="orrery-tabular text-caption text-[var(--muted)]">
            当前 {grouped.reduce((count, [, rows]) => count + rows.length, 0)} 章 · 全库{' '}
            {overview.data.total_pool_questions} 题 · {overview.data.total_published_quizzes} 套专题卷
          </span>
        )}
      </div>

      {overview.loading && !overview.data && <Loading />}
      <ErrorNotice error={overview.error} retry={overview.reload} />
      {overview.data && !grouped.length && (
        <div className="border-y border-[var(--line)] py-6">
          <Empty motif="lens" title={overview.data.chapters.length ? '没有匹配的章节' : '暂时没有收录章节'} description={overview.data.chapters.length ? '可以换个关键词，或清除学科和年级限制。' : '你可以先查看公开的教学资源。'} />
          <div className="folio-empty-action">
            {(query || grade || subject) && <button onClick={()=>{setQuery('');setGrade('');update({subject:''})}}>清除筛选</button>}
            <button onClick={()=>update({section:'resources', topic:''})}>查看学习资料 →</button>
          </div>
        </div>
      )}

      {grouped.map(([bookTitle, chapters]) => (
        <section key={bookTitle} className="space-y-3.5">
          <div className="flex items-baseline justify-between gap-3 border-b border-[var(--line)] pb-2">
            <h2
              className="m-0 flex items-center gap-2 text-[17px] font-semibold text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              <BookOpen size={16} className="text-[var(--emerald)]" aria-hidden="true" />
              {bookTitle}
            </h2>
            <span className="orrery-tabular text-caption text-[var(--muted)]">
              {chapters.length} 个核心章节
            </span>
          </div>

          <div className="folio-chapters grid grid-cols-1 md:grid-cols-2">
            {chapters.map((ch) => (
              <article
                key={ch.id}
                className="flex flex-col justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--line-strong)]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-caption">
                    <span className="orrery-section-num">
                      第 {ch.chapter_no} 章 · {ch.grade_hint}
                    </span>
                    <span className="rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--surface-2)]/70 px-2 py-0.5 text-caption text-[var(--ink-2)]">
                      {ch.gaokao_weight}
                    </span>
                  </div>

                  <h3
                    className="m-0 text-[16px] font-semibold leading-snug text-[var(--ink)]"
                    style={{ fontFamily: 'var(--font-serif)' }}
                  >
                    {ch.title}
                  </h3>

                  <p className="m-0 text-caption leading-relaxed text-[var(--muted)]">
                    <MathText text={ch.exam_tips} />
                  </p>

                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {ch.key_points.map((kp) => (
                      <button
                        key={kp}
                        type="button"
                        title="点击查看该知识点题目"
                        className="rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-caption text-[var(--ink-2)] transition-colors hover:border-[color-mix(in_srgb,var(--indigo)_38%,transparent)] hover:bg-[var(--indigo-soft)] hover:text-[var(--indigo)]"
                        onClick={() => update({ section: 'bank', subject: ch.subject, topic: kp })}
                      >
                        <MathText text={kp} />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5 border-t border-[var(--line)] pt-3">
                  <div className="flex items-center justify-between gap-2 text-caption orrery-tabular">
                    <span className="text-[var(--muted)]">
                      题库 {ch.question_count} 题 · 关联资料 {ch.resource_count} 份
                    </span>
                    <span
                      className="font-medium"
                      style={{
                        color: ch.mastery_pct !== null ? 'var(--emerald)' : 'var(--muted)',
                      }}
                    >
                      {ch.mastery_pct !== null ? `掌握率 ${ch.mastery_pct}%` : '尚未作答'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {ch.quizzes.map((qz) => (
                      <TactileButton
                        key={qz.id}
                        variant="primary"
                        size="xs"
                        title={qz.title}
                        iconRight={<ArrowRight size={12} />}
                        onClick={() => navigate('/exams/take/' + qz.id)}
                      >
                        <span className="max-w-[190px] truncate">
                          <MathText text={qz.title} />
                        </span>
                      </TactileButton>
                    ))}
                    <TactileButton
                      variant="outline"
                      size="xs"
                      onClick={() => navigate('/adaptive?subject=' + ch.subject)}
                    >
                      自适应刷题
                    </TactileButton>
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
    <div className="space-y-5">
      {/* Archival Source Note (Zero Cold Electric Blue) */}
      <div className="rounded-[var(--radius-md)] border border-[var(--line)] border-l-[3px] border-l-[var(--indigo)] bg-[var(--indigo-wash)] px-4 py-3.5 text-sm leading-6 text-[var(--ink)]">
        <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--indigo)]">
          <PencilLine size={15} aria-hidden="true" />
          资料与真题可溯源公开通道
        </div>
        <p className="m-0 mt-1 text-caption leading-6 text-[var(--ink-2)]">
          ① 本页直达国家中小学智慧教育平台、人教社、名师公开课与真题检索，可直接跳转学习；②
          如需将网页文章、成套真题导入本校题库或生成讲义，可切换至「教师角色」，在资源库与试卷工坊中一键导入与建卷。
        </p>
      </div>

      {/* Category & Search Strip */}
      <form
        className="flex flex-col gap-3 border-b border-[var(--line)] pb-4 lg:flex-row lg:items-center lg:justify-between"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          setSearch(query.trim())
        }}
      >
        <div className="overflow-x-auto orrery-no-scrollbar" data-scroll-area="true">
          <SegmentedControl
            options={DIRECTORY_CATEGORIES}
            value={category}
            onChange={setCategory}
            size="xs"
            tone="paper"
            ariaLabel="资源来源分类"
          />
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-[240px] sm:flex-none">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] pl-8 pr-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--indigo)] focus:outline-none"
              aria-label="搜索权威公开资源"
              placeholder="搜索平台、名师、专题或考点…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                if (!e.target.value) setSearch('')
              }}
            />
          </div>
          <TactileButton type="submit" variant="primary" size="sm" iconLeft={<Search size={14} />}>
            搜索
          </TactileButton>
        </div>
      </form>

      {dir.loading && !dir.data && <Loading />}
      <ErrorNotice error={dir.error} retry={dir.reload} />
      {dir.data && !dir.data.length && (
        <div className="border-y border-[var(--line)] py-6">
          <Empty title="没有匹配的公开资源" description="试试切换学科、类别或选择全部考区。" />
        </div>
      )}

      {dir.data && dir.data.length > 0 && (
        <section className="folio-public-grid grid grid-cols-1 md:grid-cols-2">
          {dir.data.map((item) => (
            <article
              key={item.id}
              className="flex flex-col justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] p-5 transition-colors hover:border-[var(--line-strong)]"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
                  <div className="flex flex-wrap items-center gap-1.5 text-[var(--muted)]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: SUBJECT_DOT[item.subject] ?? 'var(--muted)' }}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-[var(--ink-2)]">{item.platform}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{subjects[item.subject] ?? item.subject}</span>
                  </div>
                  <span className="text-caption text-[var(--muted)]">
                    {item.province_code === 'ALL'
                      ? '全国通用'
                      : provinces.find((p) => p.code === item.province_code)?.name.split(/[（(]/)[0] ||
                        item.province_code}
                  </span>
                </div>

                <h3
                  className="m-0 text-[16px] font-semibold leading-snug text-[var(--ink)]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  <MathText text={item.title} />
                </h3>

                <p className="m-0 text-[13px] leading-relaxed text-[var(--ink-2)]">
                  <MathText text={item.description} />
                </p>

                {item.knowledge_tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {item.knowledge_tags.map((t) => (
                      <span
                        key={t}
                        className="rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-caption text-[var(--ink-2)]"
                      >
                        <MathText text={t} />
                      </span>
                    ))}
                  </div>
                )}

                {item.usage_tip && (
                  <p className="orrery-marginalia m-0">
                    <strong className="font-medium text-[var(--ink-2)]">使用建议：</strong>
                    <MathText text={item.usage_tip} />
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end border-t border-[var(--line)] pt-3">
                {/^https?:\/\//i.test(item.source_url) && (
                  <a
                    className="btn primary"
                    href={item.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    前往原站学习
                    <ExternalLink size={14} />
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
      section: resource || !point.question_count ? 'resources' : 'bank',
    })
  }

  function askInLearn(q: BankQuestion) {
    const validSubject =
      q.subject === 'math' || q.subject === 'physics' || q.subject === 'chemistry'
        ? q.subject
        : 'math'
    const compactStem = q.stem.replace(/\s+/g, ' ').trim().slice(0, 180)
    const qs = new URLSearchParams({
      q: `请带我分析这道${subjects[validSubject] ?? ''}题（考点：${q.knowledge_point || '综合'}）：${compactStem}`,
      subject: validSubject,
    })
    navigate(`/learn?${qs.toString()}`)
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(250px,26%)_minmax(0,1fr)]">
      {/* Left Sticky Knowledge Point Index */}
      <aside className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] p-4 lg:sticky lg:top-[76px]">
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--line)] pb-2.5">
          <h2
            className="m-0 text-[15.5px] font-semibold text-[var(--ink)]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            知识点索引
          </h2>
          {(topic || subject) && (
            <button
              type="button"
              className="link text-caption"
              onClick={() => update({ section: 'bank', topic: '', subject: '' })}
            >
              查看全部
            </button>
          )}
        </div>

        <ScrollArea maxHeight="min(520px, calc(100dvh - 180px))" ariaLabel="知识点目录列表">
          {points.loading && !points.data && <Loading />}
          <ErrorNotice error={points.error} retry={points.reload} />
          {points.data?.length === 0 && (
            <Empty title="暂无知识点" description="可切换到全部考区查看。" />
          )}
          <div className="space-y-4 pr-1">
            {Object.entries(ICONS).map(([key, Icon]) => {
              const group = points.data?.filter((p) => p.subject === key)
              if (!group?.length) return null
              return (
                <div key={key}>
                  <h3 className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink-2)]">
                    <Icon
                      size={15}
                      style={{ color: SUBJECT_DOT[key] ?? 'var(--muted)' }}
                      aria-hidden="true"
                    />
                    {subjects[key]}
                  </h3>
                  <div className="ml-1.5 mt-1.5 space-y-0.5 border-l border-[var(--line)] pl-2.5">
                    {group.map((point) => {
                      const isSelected = selected === point
                      return (
                        <button
                          key={point.knowledge_point}
                          type="button"
                          aria-pressed={isSelected}
                          className="flex w-full items-center justify-between gap-2 rounded-[var(--radius-xs)] px-2 py-1.5 text-left text-[13px] text-[var(--ink-2)] transition-colors hover:bg-[var(--bg)] hover:text-[var(--ink)] aria-pressed:bg-[var(--indigo-soft)] aria-pressed:font-medium aria-pressed:text-[var(--indigo)]"
                          onClick={() => openPoint(point)}
                        >
                          <MathText text={point.knowledge_point} className="min-w-0 truncate" />
                          {point.question_count === 0 ? (
                            <span className="flex shrink-0 items-center gap-1 text-caption orrery-tabular text-[var(--emerald)]">
                              <BookOpenText size={12} aria-hidden="true" />
                              资料 {point.resource_count}
                            </span>
                          ) : (
                            <span className="shrink-0 text-caption orrery-tabular text-[var(--muted)]">
                              {point.question_count} 题
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </ScrollArea>
      </aside>

      {/* Right Question Ledger */}
      <section className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {topic ? (
              <Topic text={topic} clear={() => update({ section: 'bank', topic: '' })} />
            ) : (
              <h2
                className="m-0 text-[17px] font-semibold text-[var(--ink)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                全部题目
              </h2>
            )}
            {results && (
              <span className="orrery-tabular text-caption text-[var(--muted)]">共 {results.length} 题</span>
            )}
            {selected && selected.resource_count > 0 && (
              <button
                type="button"
                className="link text-caption"
                onClick={() => openPoint(selected, true)}
              >
                相关资料 {selected.resource_count} 份
                <ArrowRight size={13} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              value={difficulty}
              onChange={setDifficulty}
              options={DIFFICULTY_OPTIONS}
              ariaLabel="难度筛选"
              size="sm"
              className="w-[132px]"
            />
            <SelectField
              value={type}
              onChange={setType}
              options={QTYPE_OPTIONS}
              ariaLabel="题型筛选"
              size="sm"
              className="w-[116px]"
            />
          </div>
        </div>

        {questions.loading && !questions.data && <Loading />}
        <ErrorNotice error={questions.error} retry={questions.reload} />
        {results?.length === 0 && (
          <div className="border-y border-[var(--line)] py-6">
            <Empty title="没有符合条件的题目" description="换个知识点，或放宽难度和题型限制。" />
          </div>
        )}
        {results && results.length > 0 && (
          <QuestionList
            key={[subject, province, topic, difficulty, type].join('|')}
            items={results}
            region={(code) =>
              code === 'ALL' ? '全国通用' : provinces.find((p) => p.code === code)?.name || code
            }
            start={(id) => navigate('/exams/take/' + id)}
            askInLearn={askInLearn}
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
  askInLearn,
}: {
  items: BankQuestion[]
  region: (code: string) => string
  start: (id: number) => void
  askInLearn: (q: BankQuestion) => void
}) {
  const [limit, setLimit] = useState(10)
  return (
    <div className="space-y-4">
      {items.slice(0, limit).map((q) => (
        <article
          key={q.id}
          className="space-y-4 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] p-5"
        >
          <div className="flex flex-wrap items-center gap-2 text-caption text-[var(--muted)]">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: SUBJECT_DOT[q.subject] ?? 'var(--muted)' }}
              aria-hidden="true"
            />
            <span className="font-medium text-[var(--ink-2)]">{subjects[q.subject]}</span>
            <span className="rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-[var(--ink-2)]">
              <MathText text={q.knowledge_point} />
            </span>
            <span className="orrery-tabular">
              {q.q_type === 'mcq' ? '选择题' : '简答题'} · {levels[q.difficulty]} · {q.max_score} 分
            </span>
          </div>

          <MathText text={q.stem} className="stem block" />

          {q.q_type === 'mcq' && <ChoiceList options={q.options} />}

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-3.5">
            <span className="min-w-0 text-caption text-[var(--muted)]">
              {region(q.province_code)} · <MathText text={q.quiz_title} />
            </span>
            <div className="flex shrink-0 items-center gap-3">
              <button
                type="button"
                className="link text-caption"
                onClick={() => askInLearn(q)}
              >
                带本题进讲堂
                <ArrowUpRight size={13} />
              </button>
              <TactileButton
                variant="outline"
                size="xs"
                iconRight={<ArrowRight size={13} />}
                onClick={() => start(q.quiz_id)}
              >
                进入原卷作答
              </TactileButton>
            </div>
          </footer>
        </article>
      ))}
      {limit < items.length && (
        <div className="flex justify-center pt-1">
          <TactileButton
            variant="outline"
            size="sm"
            iconRight={<ChevronDown size={14} />}
            onClick={() => setLimit(limit + 10)}
          >
            查看更多题目（剩余 {items.length - limit} 题）
          </TactileButton>
        </div>
      )}
    </div>
  )
}

function Topic({ text, clear }: { text: string; clear: () => void }) {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 rounded-[var(--radius-xs)] border border-[color-mix(in_srgb,var(--indigo)_32%,transparent)] bg-[var(--indigo-soft)] px-2.5 py-1 text-caption font-medium text-[var(--indigo)] transition-colors hover:bg-[var(--indigo)] hover:text-[var(--on-indigo)]"
      title="清除知识点筛选"
      onClick={clear}
    >
      <MathText text={text} />
      <X size={13} />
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
    <section className="space-y-4">
      <form
        className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] pb-4"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          setSearch(query.trim())
        }}
      >
        <SelectField
          value={kind}
          onChange={setKind}
          options={MATERIAL_KIND_OPTIONS}
          ariaLabel="资料类型筛选"
          size="sm"
          className="w-[120px] sm:w-[132px]"
        />
        <div className="relative min-w-[180px] flex-1">
          <Search
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            aria-label="搜索学习资料"
            placeholder="搜索资料标题、简介或知识点…"
            className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] pl-8 pr-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--indigo)] focus:outline-none"
            onChange={(e) => {
              setQuery(e.target.value)
              if (!e.target.value) setSearch('')
            }}
          />
        </div>
        <TactileButton type="submit" variant="primary" size="sm" iconLeft={<Search size={14} />}>
          搜索
        </TactileButton>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2
            className="m-0 text-[16px] font-semibold text-[var(--ink)]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            本校共享资料
          </h2>
          {topic && <Topic text={topic} clear={() => update({ section: 'resources', topic: '' })} />}
          {data && <span className="orrery-tabular text-caption text-[var(--muted)]">共 {data.length} 份</span>}
        </div>
        <button
          type="button"
          className="link text-caption"
          onClick={() => update({ section: 'directory' })}
        >
          前往权威公开资源找更多资料
          <ArrowRight size={13} />
        </button>
      </div>

      {loading && !data && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {data &&
        (data.length ? (
          <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] px-4">
            <ResourceList items={data} />
          </div>
        ) : (
          <div className="border-y border-[var(--line)] py-6">
            <Empty title="没有匹配的学习资料" description="试试其他关键词，或切换至全部考区。" />
          </div>
        ))}
    </section>
  )
}
