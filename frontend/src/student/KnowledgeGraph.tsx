import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { use } from 'echarts/core'
import { LabelLayout } from 'echarts/features'
import { GraphChart } from 'echarts/charts'
import {
  ArrowRight,
  BookOpen,
  GitBranch,
  Orbit,
  PenLine,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react'
import { api } from '../api'
import { palette, usePlot } from '../plot'
import { chartLabel } from '../Charts'
import { askCopilot } from '../CopilotDrawer'
import ModelSwitcher from '../ModelSwitcher'
import { Empty, ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'
import { getOverview, type CurriculumChapterOverview } from './curriculum'
import { subjects, useInitialSubject } from './Practice'
import '../atlas.css'

use([GraphChart, LabelLayout])

type Subject = 'math' | 'physics' | 'chemistry'
type Node = {
  id: string
  name: string
  subject: Subject
  chapter_id?: number
  symbolSize: number
  mastery_pct: number | null
  node_type: 'subject' | 'chapter' | 'knowledge_point'
}
type Chapter = Node &
  Pick<
    CurriculumChapterOverview,
    | 'book_name'
    | 'grade_hint'
    | 'gaokao_weight'
    | 'key_points'
    | 'exam_tips'
    | 'chapter_no'
    | 'question_count'
    | 'resource_count'
    | 'handbook_resource_id'
  > & { quiz_id?: number; chapter_id: number }

type Chain = {
  id: string
  title: string
  subject: Subject
  color: string
  node_ids: string[]
}
type Graph = {
  nodes: Node[]
  links: { source: string; target: string; relation: string }[]
  chains?: Chain[]
  summary: {
    total_chapters: number
    covered_chapters: number
    total_handbooks: number
    mastered_chapters: number
  }
}

const subjectColor: Record<Subject, string> = {
  math: '#f5c451',
  physics: '#f472b6',
  chemistry: '#2dd4bf',
}

function ConstellationCanvas({
  graph,
  searchQuery,
  activeChain,
  selectedId,
  onPick,
}: {
  graph: Graph
  searchQuery: string
  activeChain: Chain | null
  selectedId?: string
  onPick: (n: Node) => void
}) {
  const ref = usePlot(
    useCallback(
      (w: number, h: number) => {
        const p = palette()
        const roots = graph.nodes.filter((n) => n.node_type === 'subject')
        const single = roots.length === 1
        const q = searchQuery.trim().toLowerCase()
        const chainSet = new Set(activeChain?.node_ids ?? [])

        // Arrange subjects in organic constellation clusters like LearnHarness
        const clusterCenters: Record<string, [number, number]> = single
          ? { [roots[0]?.subject || 'math']: [w * 0.5, h * 0.48] }
          : {
              math: [w * 0.64, h * 0.34],
              physics: [w * 0.31, h * 0.58],
              chemistry: [w * 0.64, h * 0.74],
            }

        const chaptersBySub: Record<string, Node[]> = {}
        graph.nodes
          .filter((n) => n.node_type === 'chapter')
          .forEach((n) => {
            ;(chaptersBySub[n.subject] ||= []).push(n)
          })

        const nodes = graph.nodes.map((n) => {
          const isRoot = n.node_type === 'subject'
          const isLeaf = n.node_type === 'knowledge_point'
          const [cx, cy] = clusterCenters[n.subject] || [w * 0.5, h * 0.5]
          const subChs = chaptersBySub[n.subject] || []
          const chIdx = subChs.findIndex((c) => c.chapter_id === n.chapter_id)
          const totalCh = Math.max(1, subChs.length)

          // Spiral chain coordinates so nodes form clean delicate constellation chains
          const tFrac = chIdx >= 0 ? chIdx / totalCh : 0
          const theta = tFrac * Math.PI * 2.15 - Math.PI * 0.65
          const baseR = Math.min(w, h) * (single ? 0.31 : 0.165) * (0.58 + 0.52 * ((chIdx % 3) / 2))
          const leafIdx = isLeaf ? Number(n.id.split(':').at(-1) || 0) : 0
          const leafAngle = theta + (leafIdx - 1) * 0.45
          const leafR = single ? 56 : 34

          const x = isRoot
            ? cx
            : cx + Math.cos(theta) * baseR + (isLeaf ? Math.cos(leafAngle) * leafR : 0)
          const y = isRoot
            ? cy
            : cy + Math.sin(theta) * baseR + (isLeaf ? Math.sin(leafAngle) * leafR : 0)

          const title = chartLabel(n.name)
          const matchedSearch = !q || title.toLowerCase().includes(q)
          const inChain = !activeChain || chainSet.has(n.id) || (isLeaf && chainSet.has(`ch:${n.chapter_id}`))
          const isSelected = selectedId === n.id
          const tone = subjectColor[n.subject] || '#38bdf8'

          // LearnHarness aesthetic: crisp small luminous star dots + soft halo on subject center
          const dotSize = isRoot
            ? 14
            : isSelected
              ? 13
              : isLeaf
                ? 4.5
                : activeChain && inChain
                  ? 9.5
                  : 7.5

          const dimmed = (q && !matchedSearch) || (activeChain && !inChain && !isRoot)

          return {
            id: n.id,
            name: title,
            x,
            y,
            symbolSize: dotSize,
            itemStyle: {
              color: isRoot
                ? tone
                : isSelected
                  ? '#ffffff'
                  : n.mastery_pct !== null && n.mastery_pct >= 80
                    ? '#10b981'
                    : isLeaf
                      ? 'rgba(226,232,240,0.85)'
                      : '#f8fafc',
              borderColor: isSelected ? tone : isRoot ? '#ffffff' : tone,
              borderWidth: isSelected ? 3 : isRoot ? 1.5 : isLeaf ? 0 : 1.2,
              shadowBlur: isRoot ? 26 : isSelected ? 22 : activeChain && inChain ? 14 : 7,
              shadowColor: isSelected || isRoot || (activeChain && inChain) ? tone : 'rgba(255,255,255,0.45)',
              opacity: dimmed ? 0.16 : 1,
            },
            label: {
              show: isRoot || isSelected || (!!q && matchedSearch) || (!!activeChain && inChain && !isLeaf),
              position: isRoot ? 'inside' : 'top',
              distance: 7,
              formatter: isRoot ? n.name : title.split(/[，、（与]/)[0].slice(0, 9),
              color: isRoot ? tone : '#f1f5f9',
              fontSize: isRoot ? 13.5 : 11.5,
              fontWeight: isRoot || isSelected ? 600 : 400,
              backgroundColor: isRoot ? 'rgba(9,9,11,0.72)' : 'transparent',
              padding: isRoot ? [4, 10] : 0,
              borderRadius: isRoot ? 999 : 0,
            },
            emphasis: {
              label: {
                show: true,
                formatter: title,
                color: '#ffffff',
                backgroundColor: 'rgba(9,9,11,0.88)',
                padding: [4, 8],
                borderRadius: 6,
              },
            },
            tooltip: {
              formatter:
                title +
                (isRoot
                  ? '（点击聚焦学科星群）'
                  : '\n' + (n.mastery_pct === null ? '待测评' : '掌握率 ' + n.mastery_pct + '%')),
            },
          }
        })

        // Filter out noisy root-spoke links when prerequisite chains exist so the constellation looks clean & chain-like!
        const links = graph.links
          .filter((l) => l.relation !== '包含章节' || single)
          .map((l) => {
            const isPrereq = l.relation === '前置依赖'
            const isCross = l.relation === '跨科关联'
            const chainHit =
              activeChain &&
              chainSet.has(l.source) &&
              chainSet.has(l.target) &&
              isPrereq
            return {
              ...l,
              lineStyle: {
                color: chainHit
                  ? activeChain.color
                  : isCross
                    ? 'rgba(56,189,248,0.42)'
                    : isPrereq
                      ? 'rgba(241,245,249,0.34)'
                      : 'rgba(241,245,249,0.16)',
                width: chainHit ? 2.4 : isPrereq ? 1.25 : 0.85,
                type: isCross ? 'dashed' : 'solid',
                opacity: activeChain && !chainHit ? 0.14 : 1,
                curveness: isCross ? 0.22 : 0.06,
              },
            }
          })

        return {
          backgroundColor: 'transparent',
          tooltip: {
            ...p.tooltip,
            backgroundColor: 'rgba(15, 23, 42, 0.94)',
            borderColor: 'rgba(148, 163, 184, 0.25)',
            textStyle: { color: '#f8fafc', fontSize: 12 },
          },
          animationDuration: 500,
          series: [
            {
              type: 'graph',
              layout: 'none',
              data: nodes,
              links,
              roam: true,
              draggable: true,
              scaleLimit: { min: 0.45, max: 4.5 },
              labelLayout: { hideOverlap: true },
              emphasis: {
                focus: 'adjacency',
                lineStyle: { width: 2.2, opacity: 1, color: '#ffffff' },
              },
            },
          ],
        }
      },
      [graph, searchQuery, activeChain, selectedId],
    ),
    (id) => {
      const node = graph.nodes.find((n) => n.id === id)
      if (node) onPick(node)
    },
  )

  return (
    <div
      className="constellation-canvas"
      ref={ref}
      role="img"
      aria-label="链式网状星图：支持搜索节点、高亮前置依赖链、缩放与拖拽"
    />
  )
}

export default function KnowledgeGraph() {
  const [params, setParams] = useSearchParams()
  const subject = useInitialSubject()
  const [searchQuery, setSearchQuery] = useState('')
  const [chainOpen, setChainOpen] = useState(false)
  const [activeChainId, setActiveChainId] = useState<string>('')
  const [intent, setIntent] = useState<'teach' | 'practice'>('teach')
  const [goalInput, setGoalInput] = useState('')
  const [rev, reset] = useState(0)
  const { navigate } = useWorkspace()

  const { data, loading, error, reload } = useLoad(
    async () =>
      (await api.get<Graph>('/api/knowledge-graph', { params: { subject: subject || undefined } })).data,
    [subject],
  )
  const overview = useLoad(getOverview, [])

  const chapters = data?.nodes.filter((n) => n.node_type === 'chapter') as Chapter[] | undefined
  const selected =
    chapters?.find((n) => n.chapter_id === Number(params.get('chapter'))) ||
    chapters?.find((n) => n.subject === 'math') ||
    chapters?.[0]
  const exact = overview.data?.chapters.find((c) => c.id === selected?.chapter_id)
  const handbook = exact?.handbook_resource_id || selected?.handbook_resource_id
  const quiz = exact?.quizzes[0]?.id || selected?.quiz_id
  const chains = data?.chains ?? []
  const activeChain = useMemo(
    () => chains.find((c) => c.id === activeChainId) ?? null,
    [chains, activeChainId],
  )

  function choose(s: string, id?: number) {
    setParams({ ...(s ? { subject: s } : {}), ...(id ? { chapter: String(id) } : {}) }, { replace: true })
  }

  function launchGoal(e: React.FormEvent) {
    e.preventDefault()
    const targetTitle = goalInput.trim() || selected?.name || '导数与函数'
    if (intent === 'practice' && quiz) {
      navigate('/exams/take/' + quiz)
      return
    }
    askCopilot(
      `请以「苏格拉底式精讲 + 前置概念诊断」的方式带我系统攻克：${targetTitle}（先用 1 个问题测试我的基础理解，再分步讲解核心公式与高考模型）。`,
      selected?.subject,
    )
    setGoalInput('')
  }

  return (
    <div className="stack">
      <div className="row justify-between">
        <div>
          <h1>链式网状知识星图</h1>
          <p className="muted text-xs mt-1">
            参考 LearnHarness 链式星群设计：按学科星云聚类、呈现章节前置依赖链，支持节点检索与底部直接发起教学或刷题。
          </p>
        </div>
        <div className="subjects">
          {['', ...Object.keys(subjects)].map((s) => (
            <button
              key={s}
              aria-pressed={subject === s}
              onClick={() => {
                setActiveChainId('')
                choose(s)
              }}
            >
              {s ? '高中' + subjects[s] : '全部三科星群'}
            </button>
          ))}
        </div>
      </div>

      {loading && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {data && !selected && <Empty title="当前学科暂无章节" />}

      {data && selected && (
        <div className="graph-stage">
          {/* Obsidian LearnHarness Constellation Viewport */}
          <section className="constellation-stage">
            <div className="constellation-nebula" aria-hidden="true" />

            {/* Floating Top Toolbar: Search nodes + Chains + Reset */}
            <div className="constellation-topbar">
              <div className="constellation-search">
                <Search size={14} className="opacity-65" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search nodes...（搜索章节或考点）"
                />
              </div>

              <div className="constellation-top-btns">
                <div className="relative">
                  <button
                    type="button"
                    className={'lh-pill' + (activeChain ? ' is-lit' : '')}
                    onClick={() => setChainOpen((v) => !v)}
                  >
                    <GitBranch size={13} />
                    <span>{activeChain ? activeChain.title : `Chains (${chains.length})`}</span>
                  </button>
                  {chainOpen && (
                    <div className="constellation-chain-menu">
                      <button
                        type="button"
                        className={!activeChainId ? 'is-active' : ''}
                        onClick={() => {
                          setActiveChainId('')
                          setChainOpen(false)
                        }}
                      >
                        显示全部知识链
                      </button>
                      {chains.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={activeChainId === c.id ? 'is-active' : ''}
                          onClick={() => {
                            setActiveChainId(c.id)
                            setChainOpen(false)
                          }}
                        >
                          <i style={{ background: c.color }} />
                          <span>{c.title}</span>
                          <small>{c.node_ids.length} 节点</small>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="lh-pill"
                  onClick={() => {
                    setSearchQuery('')
                    setActiveChainId('')
                    reset((r) => r + 1)
                  }}
                  title="重置星图视角"
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            <ConstellationCanvas
              graph={data}
              key={rev}
              searchQuery={searchQuery}
              activeChain={activeChain}
              selectedId={`ch:${selected.chapter_id}`}
              onPick={(n) => (n.node_type === 'subject' ? choose(n.subject) : choose(subject, n.chapter_id))}
            />

            {/* Floating Bottom LearnHarness Composer inside the Graph */}
            <form className="constellation-composer" onSubmit={launchGoal}>
              <div className="constellation-input-row">
                <input
                  value={goalInput}
                  onChange={(e) => setGoalInput(e.target.value)}
                  placeholder={
                    intent === 'teach'
                      ? `你想学什么？（当前选中：${selected.name}）`
                      : `你想练习哪一章？（当前选中：${selected.name}）`
                  }
                />
                <button type="submit" className="constellation-send" aria-label="开始学习或练习">
                  <ArrowRight size={16} />
                </button>
              </div>
              <div className="constellation-composer-foot">
                <div className="constellation-mode-tabs">
                  <button
                    type="button"
                    aria-pressed={intent === 'teach'}
                    onClick={() => setIntent('teach')}
                  >
                    TEACH 精讲
                  </button>
                  <button
                    type="button"
                    aria-pressed={intent === 'practice'}
                    onClick={() => setIntent('practice')}
                  >
                    PRACTICE 测验
                  </button>
                </div>
                <ModelSwitcher align="up" compact />
              </div>
            </form>
          </section>

          {/* Right Knowledge Capsule */}
          <aside className="card capsule">
            <div className="row justify-between">
              <strong className="row text-brand">
                <Orbit size={18} />
                星图节点胶囊
              </strong>
              <span className="badge amber">{selected.gaokao_weight}</span>
            </div>
            <select
              className="field"
              aria-label="选择图谱章节"
              value={selected.chapter_id}
              onChange={(e) => choose(subject, +e.target.value)}
            >
              {chapters?.map((n) => (
                <option key={n.id} value={n.chapter_id}>
                  {subjects[n.subject]} · 第{n.chapter_no}章 {n.name}
                </option>
              ))}
            </select>
            <div>
              <h2>
                <MathText text={selected.name} />
              </h2>
              <p className="muted mt-1.5 text-xs">
                {subjects[selected.subject]} · {selected.grade_hint} · {selected.book_name}
              </p>
            </div>
            <div>
              <h3>名师考情贴士</h3>
              <MathText text={selected.exam_tips} />
            </div>
            <div>
              <h3>核心考点节点</h3>
              <div className="row !gap-1.5">
                {selected.key_points.map((t) => (
                  <span className="badge blue" key={t}>
                    <MathText text={t} />
                  </span>
                ))}
              </div>
            </div>
            <div>
              <div className="row justify-between text-xs mb-2">
                <span>
                  {selected.question_count} 题 · {selected.resource_count} 份资料
                </span>
                <strong>
                  {selected.mastery_pct === null ? '待测评' : '掌握率 ' + selected.mastery_pct + '%'}
                </strong>
              </div>
              <div className="h-1.5 bg-[var(--surface-2)] rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    background: subjectColor[selected.subject],
                    width: (selected.mastery_pct || 0) + '%',
                  }}
                />
              </div>
            </div>
            <div className="actions">
              <button
                className="btn primary"
                onClick={() => navigate('/textbooks?subject=' + selected.subject)}
              >
                <Sparkles size={15} />
                打开全屏 AI 课本精讲
              </button>
              <button
                className="btn"
                disabled={!handbook}
                onClick={() => navigate('/notes?handbook=' + handbook)}
              >
                <BookOpen size={15} />
                精读本章公式讲义
              </button>
              <button className="btn ghost" disabled={!quiz} onClick={() => navigate('/exams/take/' + quiz)}>
                <PenLine size={15} />
                立即做本章专题卷
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
