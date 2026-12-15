import { memo, useCallback, useState } from 'react'
import { use, type EChartsCoreOption } from 'echarts/core'
import { BarChart as Bar, LineChart as Line, RadarChart as Radar } from 'echarts/charts'
import { GridComponent, RadarComponent, TooltipComponent } from 'echarts/components'
import { palette, usePlot } from './plot'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import katex from 'katex'

// ECharts SVG labels accept plain text. Extract the readable math characters,
// excluding the source annotation, for both the chart and its accessible name.
export function chartLabel(label: string) {
  return label.replace(
    /\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$|\\\(([\s\S]+?)\\\)|\\frac\{[^{}]*\}\{[^{}]*\}/g,
    (raw, block, inline, parens) => {
      const html = katex.renderToString(block ?? inline ?? parens ?? raw, {
        output: 'mathml',
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      })
      const node = new DOMParser().parseFromString(html, 'text/html').body
      node.querySelector('annotation')?.remove()
      // Flatten nested fractions from the inside out, keeping division unambiguous.
      for (const fraction of [...node.querySelectorAll('mfrac')].reverse()) {
        const [numerator, denominator] = fraction.children
        fraction.replaceWith('(' + numerator.textContent + ')/(' + denominator.textContent + ')')
      }
      return node.textContent || '公式'
    },
  )
}

use([GridComponent, RadarComponent, TooltipComponent, Line, Bar, Radar])

type Data = { labels: string[]; values: number[] }
export type ScorePoint = { quiz_title: string; score: number; max_score: number; accuracy_pct: number }
type ChartProps = Data & { kind: 'score' | 'difficulty' | 'mastery' | 'error'; scoreDetails?: string[] }
const invisible = { show: false }
const names = { score: '得分率', mastery: '掌握率', difficulty: '难度', error: '错误率' }

function options({ labels, values, kind, scoreDetails }: ChartProps, width: number): EChartsCoreOption {
  const { blue, teal, muted, line, surface, ink, soft, rose, amber } = palette()
  const gridLine = { lineStyle: { type: 'dashed', color: line } }
  const base = {
    animation: false,
    textStyle: {
      color: muted,
      fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, Microsoft YaHei, PingFang SC, sans-serif',
      fontSize: 12,
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      renderMode: 'richText',
      backgroundColor: surface,
      borderColor: line,
      borderWidth: 1,
      padding: [9, 12],
      textStyle: { color: ink, fontSize: 12 },
      axisPointer: { lineStyle: { color: muted, type: 'dashed' } },
      valueFormatter: (v: number) => (kind === 'difficulty' ? 'Level ' + v : v + '%'),
    },
  }
  if (kind === 'mastery' && labels.length >= 3) {
    const radius = Math.max(38, Math.min(88, width * 0.25))
    const available = Math.max(38, Math.floor(width / 2 - radius - 10))
    return {
      ...base,
      tooltip: { ...base.tooltip, trigger: 'item' },
      radar: {
        shape: 'polygon',
        splitNumber: 5,
        radius,
        axisNameGap: 10,
        axisName: { fontSize: 12, color: ink, width: available, overflow: 'truncate' },
        indicator: labels.map((name) => ({ name, min: 0, max: 100 })),
        splitArea: { areaStyle: { color: [surface, soft] } },
        splitLine: { lineStyle: { color: line } },
        axisLine: { lineStyle: { color: line } },
      },
      series: [
        {
          name: names[kind],
          type: 'radar',
          data: [{ name: names[kind], value: values }],
          symbol: 'circle',
          symbolSize: 6,
          itemStyle: { color: surface, borderWidth: 2, borderColor: teal },
          areaStyle: { color: teal, opacity: 0.14 },
          lineStyle: { width: 2, color: teal },
        },
      ],
    }
  }
  // One or two dimensions have no polygon area. Use the same 0–100 scale as bars.
  if (kind === 'error' || kind === 'mastery') {
    const mastery = kind === 'mastery'
    return {
      ...base,
      tooltip: { ...base.tooltip, axisPointer: { type: 'shadow' } },
      grid: { left: 0, right: 46, top: mastery ? 46 : 8, bottom: mastery ? 45 : 8, containLabel: true },
      xAxis: {
        type: 'value',
        min: 0,
        max: 100,
        interval: width < 400 ? 50 : 25,
        splitLine: gridLine,
        axisLabel: { color: muted, formatter: '{value}%', margin: 14 },
      },
      yAxis: {
        type: 'category',
        data: labels,
        inverse: true,
        axisTick: invisible,
        axisLine: invisible,
        axisLabel: {
          color: muted,
          interval: 0,
          width: Math.min(145, width * 0.32),
          overflow: 'truncate',
          margin: 12,
        },
      },
      series: [
        {
          type: 'bar',
          name: names[kind],
          data: mastery
            ? values
            : values.map((value) => ({
                value,
                itemStyle: { color: value >= 60 ? rose : value >= 35 ? amber : blue },
              })),
          barMaxWidth: 18,
          itemStyle: { color: teal, borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: 'right', formatter: '{c}%', color: ink, distance: 7 },
        },
      ],
    }
  }
  const levels = kind === 'difficulty'
  return {
    ...base,
    tooltip: {
      ...base.tooltip,
      formatter: scoreDetails
        ? ([{ dataIndex }]: { dataIndex: number }[]) => labels[dataIndex] + '\n' + scoreDetails[dataIndex]
        : undefined,
    },
    grid: { left: 3, right: 21, top: 19, bottom: 8, containLabel: true },
    xAxis: {
      type: 'category',
      data: labels,
      boundaryGap: labels.length < 2,
      axisTick: invisible,
      axisLine: invisible,
      axisLabel: { color: muted, margin: 16, hideOverlap: true, width: 68, overflow: 'truncate' },
    },
    yAxis: {
      type: 'value',
      min: levels ? 1 : 0,
      max: levels ? 3 : 100,
      interval: levels ? 1 : 25,
      axisLabel: { color: muted, margin: 12, formatter: levels ? 'Lv. {value}' : '{value}%' },
      axisLine: invisible,
      axisTick: invisible,
      splitLine: gridLine,
    },
    series: [
      {
        type: 'line',
        data: values,
        name: names[kind],
        smooth: levels ? false : 0.28,
        symbol: 'circle',
        symbolSize: 7,
        clip: false,
        lineStyle: { width: 2.5, color: blue },
        itemStyle: { color: surface, borderColor: blue, borderWidth: 2 },
        areaStyle: { color: blue, opacity: 0.14 },
      },
    ],
  }
}

const Chart = memo(
  function Chart(props: ChartProps) {
    const { labels, values, kind, scoreDetails } = props
    const target = usePlot(useCallback((width: number) => options(props, width), [props]))
    return (
      <div
        ref={target}
        role="img"
        aria-label={
          names[kind] +
          '，' +
          labels
            .map((s, i) => s + ' ' + (scoreDetails?.[i] ?? values[i] + (kind === 'difficulty' ? '' : '%')))
            .join('，')
        }
        className="w-full min-w-0"
        style={{ height: kind === 'error' ? Math.max(246, labels.length * 32 + 46) : 250 }}
      />
    )
  },
  (prev, next) =>
    prev.kind === next.kind &&
    prev.values.length === next.values.length &&
    prev.values.every(
      (v, i) =>
        v === next.values[i] &&
        prev.labels[i] === next.labels[i] &&
        prev.scoreDetails?.[i] === next.scoreDetails?.[i],
    ),
)

export function ScoreChart({ labels, scores }: { labels: string[]; scores: ScorePoint[] }) {
  const scoreDetails = scores.map(
    (s) =>
      chartLabel(s.quiz_title) + '\n' + s.score + ' / ' + s.max_score + ' 分  ·  ' + s.accuracy_pct + '%',
  )
  return (
    <Chart
      labels={labels}
      values={scores.map((s) => s.accuracy_pct)}
      scoreDetails={scoreDetails}
      kind="score"
    />
  )
}

export function TrajectoryChart({ values }: Pick<Data, 'values'>) {
  return <Chart labels={values.map((_, i) => '第' + (i + 1) + '题')} values={values} kind="difficulty" />
}

export function BarChart(props: Data) {
  return <Chart {...props} labels={props.labels.map(chartLabel)} kind="error" />
}

export function RadarChart({ labels, values }: Data) {
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(labels.length / 8))
  const current = Math.min(page, pages - 1)
  const start = Math.floor((current * labels.length) / pages)
  const end = Math.floor(((current + 1) * labels.length) / pages)
  return (
    <>
      <Chart
        labels={labels.slice(start, end).map(chartLabel)}
        values={values.slice(start, end)}
        kind="mastery"
      />
      {pages > 1 && (
        <div className="row justify-center text-xs">
          <button
            className="btn ghost"
            aria-label="上一组知识点"
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span className="muted">
            第 {current + 1} / {pages} 组
          </span>
          <button
            className="btn ghost"
            aria-label="下一组知识点"
            disabled={current === pages - 1}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </>
  )
}
