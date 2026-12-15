import { useState, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { use } from 'echarts/core'
import { LabelLayout } from 'echarts/features'
import { GraphChart } from 'echarts/charts'
import { BookOpen, Orbit, PenLine, Sparkles, RotateCcw } from 'lucide-react'
import { api } from '../api'
import { palette, usePlot } from '../plot'
import { chartLabel } from '../Charts'
import { askCopilot } from '../CopilotDrawer'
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
type Graph = {
  nodes: Node[]
  links: { source: string; target: string; relation: string }[]
  summary: {
    total_chapters: number
    covered_chapters: number
    total_handbooks: number
    mastered_chapters: number
  }
}
const state = (n: Node) =>
  n.node_type === 'subject'
    ? 0
    : n.mastery_pct === null
      ? 4
      : n.mastery_pct >= 80
        ? 1
        : n.mastery_pct >= 60
          ? 2
          : 3
const legend = ['学科核心', '已掌握 ≥80%', '提升中', '待巩固 <60%', '待测评']
const paint = ['#8585f4', 'var(--teal)', 'var(--blue)', 'var(--rose)', 'var(--muted)']
function Cloud({ graph, circle, onPick }: { graph: Graph; circle: boolean; onPick: (n: Node) => void }) {
  const ref = usePlot(
    useCallback(
      (w: number, h: number) => {
        const p = palette()
        const paletteByLevel = [p.dark ? '#8784ec' : '#625ad3', p.teal, p.blue, p.rose, p.muted]
        const roots = graph.nodes.filter((n) => n.node_type === 'subject')
        const small = w < 480
        const single = roots.length === 1
        const scale = Math.min(w, h)
        const nodes = graph.nodes.map((n) => {
          const root = n.node_type === 'subject',
            leaf = n.node_type === 'knowledge_point'
          const group = roots.findIndex((r) => r.subject === n.subject)
          const a = (group * Math.PI * 2) / roots.length - Math.PI / 2
          const cx = w * (0.5 + (single ? 0 : 0.247) * Math.cos(a)),
            cy = h * (0.5 + (single ? 0 : 0.24) * Math.sin(a))
          const angle =
            ((n.chapter_id || 0) * Math.PI) / 5 + (leaf ? (Number(n.id.split(':').at(-1)) - 1) * 0.16 : 0)
          const radius = root ? 0 : scale * (single ? 0.29 : 0.148) * (leaf ? 1.35 : 1)
          const color = paletteByLevel[state(n)]
          const title = chartLabel(n.name)
          const label = root ? n.name.slice(2) : title.split(/[，、（与]/)[0].slice(0, 7)
          return {
            id: n.id,
            name: title,
            x: cx + Math.cos(angle) * radius,
            y: cy + Math.sin(angle) * radius,
            fixed: root && !circle,
            symbolSize: root
              ? small
                ? 34
                : 54
              : leaf
                ? single
                  ? 9
                  : 5
                : n.symbolSize * (single ? 0.82 : small ? 0.35 : 0.55),
            itemStyle: {
              color: !root && !leaf && state(n) === 4 ? p.soft : color,
              borderColor: root ? '#b9bbff' : color,
              borderWidth: root ? 2 : leaf ? 0 : 1.6,
              shadowBlur: root ? 18 : leaf || !p.dark ? 0 : 5,
              shadowColor: color,
              opacity: leaf ? 0.65 : 1,
            },
            label: {
              show: root || (!leaf && (!small || single)),
              position: root ? 'inside' : 'bottom',
              formatter: label,
              color: root ? '#fff' : p.ink,
              fontSize: root ? 14 : 11,
              fontWeight: root ? 700 : 500,
              textBorderWidth: root ? 0 : 3,
              textBorderColor: p.surface,
            },
            emphasis: { label: { show: true, formatter: root ? label : title } },
            tooltip: {
              formatter:
                title +
                (root ? '' : '\n' + (n.mastery_pct === null ? '待测评' : '掌握率 ' + n.mastery_pct + '%')),
            },
          }
        })
        return {
          tooltip: p.tooltip,
          animationDuration: 400,
          series: [
            {
              type: 'graph',
              selectedMode: 'single',
              select: {
                itemStyle: { borderColor: p.ink, borderWidth: 3, shadowBlur: 15, shadowColor: p.blue },
              },
              layout: circle ? 'circular' : 'force',
              data: nodes,
              links: graph.links,
              roam: true,
              draggable: true,
              scaleLimit: { min: 0.5, max: 5 },
              top: single || circle ? '11%' : '14%',
              bottom: '12%',
              left: small ? '17%' : '12%',
              right: small ? '17%' : '12%',
              labelLayout: { hideOverlap: true },
              emphasis: { focus: 'adjacency', lineStyle: { width: 2.5, opacity: 1, color: p.blue } },
              lineStyle: {
                color: p.dark ? '#5576a5' : '#8ca4c5',
                opacity: 0.7,
                width: 1.2,
                curveness: circle ? 0.21 : 0.05,
              },
              force: {
                repulsion: single ? [35, 260] : [small ? 6 : 13, small ? 36 : 68],
                gravity: 0.065,
                edgeLength: single ? [35, 82] : [small ? 24 : 17, small ? 48 : 64],
                friction: 0.52,
                layoutAnimation: true,
              },
            },
          ],
        }
      },
      [graph, circle],
    ),
    (id) => {
      const node = graph.nodes.find((n) => n.id === id)
      if (node) onPick(node)
    },
  )
  return (
    <div className="graph-plot" ref={ref} role="img" aria-label="可缩放和拖动的学科、章节与知识点关系图" />
  )
}
export default function KnowledgeGraph() {
  const [params, setParams] = useSearchParams()
  const subject = useInitialSubject()
  const [circle, layout] = useState(false)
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
  const summary = data?.summary
  function choose(s: string, id?: number) {
    setParams({ ...(s ? { subject: s } : {}), ...(id ? { chapter: String(id) } : {}) }, { replace: true })
  }
  const coverage = Math.min(summary?.total_handbooks || 0, summary?.covered_chapters || 0)
  return (
    <div className="stack">
      <div className="row justify-between">
        <h1>数理化知识图谱</h1>
        {summary && (
          <span className="badge teal">
            {coverage}/{summary.total_chapters} 章讲义与题库覆盖 ·{' '}
            {Math.round((coverage * 100) / (summary.total_chapters || 1))}%
          </span>
        )}
      </div>
      <div className="row justify-between">
        <div className="subjects">
          {['', ...Object.keys(subjects)].map((s) => (
            <button key={s} aria-pressed={subject === s} onClick={() => choose(s)}>
              {s ? '高中' + subjects[s] : '全部三科'}
            </button>
          ))}
        </div>
        <div className="subjects">
          {['力导向星云', '环形辐射'].map((s, i) => (
            <button key={s} aria-pressed={circle === !!i} onClick={() => layout(!!i)}>
              {s}
            </button>
          ))}
        </div>
      </div>
      {loading && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {data && !selected && <Empty title="当前学科暂无章节" />}
      {data && selected && (
        <div className="graph-stage">
          <section className="sky-panel card">
            <div className="row graph-legend">
              {legend.map((t, i) => (
                <span key={t} className="key-dot">
                  <i style={{ background: paint[i] }} />
                  {t}
                </span>
              ))}
            </div>
            <Cloud
              graph={data}
              key={rev}
              circle={circle}
              onPick={(n) => (n.node_type === 'subject' ? choose(n.subject) : choose(subject, n.chapter_id))}
            />
            <div className="row muted justify-between text-xs">
              点击学科聚焦，拖动节点，滚轮缩放
              <button className="link text-xs" onClick={() => reset(rev + 1)}>
                <RotateCcw size={13} />
                重置视图
              </button>
            </div>
          </section>
          <aside className="card capsule">
            <div className="row justify-between">
              <strong className="row text-brand">
                <Orbit size={19} />
                知识胶囊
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
              <p className="muted mt-2 text-xs">
                {subjects[selected.subject]} · {selected.grade_hint} · {selected.book_name}
              </p>
            </div>
            <div>
              <h3>名师考情贴士</h3>
              <MathText text={selected.exam_tips} />
            </div>
            <div>
              <h3>核心考点</h3>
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
              <div className="h-1.5 bg-stone-200 rounded-full">
                <div
                  className="h-full rounded-full"
                  style={{ background: paint[state(selected)], width: (selected.mastery_pct || 0) + '%' }}
                />
              </div>
            </div>
            <div className="actions">
              <button
                className="btn primary"
                disabled={!handbook}
                onClick={() => navigate('/notes?handbook=' + handbook)}
              >
                <BookOpen />
                精读本章官方讲义
              </button>
              <button className="btn" disabled={!quiz} onClick={() => navigate('/exams/take/' + quiz)}>
                <PenLine />
                立即做本章专题卷
              </button>
              <button
                className="btn ghost text-brand"
                onClick={() =>
                  askCopilot(
                    '请用例题讲透《' +
                      selected.name +
                      '》的' +
                      selected.key_points.join('、') +
                      '，指出易错点。',
                    selected.subject,
                  )
                }
              >
                <Sparkles />
                召唤 AI 助教讲透本章
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
