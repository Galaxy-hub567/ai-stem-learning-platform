import { useCallback, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { use, registerMap } from 'echarts/core'
import { GeoComponent } from 'echarts/components'
import { EffectScatterChart, MapChart } from 'echarts/charts'
import {
  ArrowRight,
  ArrowRightLeft,
  Atom,
  BookOpen,
  Check,
  ChevronDown,
  FlaskConical,
  Globe2,
  MapPin,
  Search,
  Sigma,
  Sparkles,
  Target,
} from 'lucide-react'
import { api, errorMessage } from './api'
import { askCopilot } from './CopilotDrawer'
import { palette, usePlot } from './plot'
import { Empty, ErrorNotice, Loading, MathText, ProvinceOptions, useLoad, useWorkspace } from './ui'
import type { ProvinceOut, UserOut } from './types'
import './atlas.css'

use([GeoComponent, MapChart, EffectScatterChart])
const regions = ['', '新课标 I 卷', '新课标 II 卷', '自主命题']
const colors = ['var(--blue)', 'var(--blue)', 'var(--teal)', 'var(--amber)']
const subjects = [
  ['math', '数学', Sigma, 'math_style'],
  ['physics', '物理', Atom, 'physics_style'],
  ['chemistry', '化学', FlaskConical, 'chemistry_style'],
] as const
type Centers = Record<string, number[]>
async function geography() {
  const res = await fetch('/geo/china.json')
  if (!res.ok) throw new Error('地图加载失败，请重试')
  const geo = await res.json()
  if (!Array.isArray(geo?.features) || !geo.features.length) throw new Error('本地地图数据不可用。')
  const centers: Centers = {}
  for (const { properties: p } of geo.features) centers[p.name] = p.centroid || p.center
  registerMap('china', geo)
  return centers
}
const short = (name: string) => name.replace(/(壮族|回族|维吾尔)?自治区$|[省市]$/, '').split('（')[0]
function MapView({
  centers,
  selected,
  region,
  pick,
}: {
  centers: Centers
  selected: string
  region: string
  pick: (p: ProvinceOut) => void
}) {
  const { provinces, user } = useWorkspace()
  const ref = usePlot(
    useCallback(
      (width: number) => {
        const c = palette()
        const current = provinces.find((p) => p.code === user.province_code)
        const points =
          current && centers[current.name] ? [{ name: current.name, value: centers[current.name] }] : []
        const compact = width < 480
        const fill = c.dark
          ? ['#213653', '#2567cb', '#087c72', '#d78c26']
          : ['#d4deeb', '#548ff0', '#37b49c', '#f1b43c']
        const describe = (p: ProvinceOut) => {
          const wrap = (t: string) => t.match(new RegExp('.{1,' + (compact ? 16 : 23) + '}', 'g'))?.join('\n')
          return [
            p.name + '  ·  ' + p.exam_region,
            wrap(p.textbook_version),
            ...subjects.map(([s, label]) =>
              wrap(label + '  ' + (p.high_freq_topics[s] || []).slice(0, 2).join('、')),
            ),
          ].join('\n')
        }
        return {
          tooltip: c.tooltip,
          geo: {
            map: 'china',
            tooltip: { show: true },
            roam: true,
            scaleLimit: { min: 1, max: 6 },
            layoutCenter: ['50%', '51%'],
            layoutSize: '98%',
            selectedMode: false,
            itemStyle: {
              areaColor: fill[0],
              borderColor: c.dark ? '#6ea9cd' : '#fff',
              borderWidth: 0.85,
              shadowColor: c.dark ? '#02081688' : '#16375620',
              shadowBlur: 9,
            },
            emphasis: {
              itemStyle: { areaColor: c.dark ? '#329df1' : '#1666cf', borderColor: '#fff', borderWidth: 2 },
              label: {
                show: true,
                color: '#fff',
                formatter: ({ name }: { name: string }) => short(name),
                textBorderColor: '#174172',
                textBorderWidth: 3,
              },
            },
            regions: provinces
              .filter((p) => p.code !== 'ALL')
              .map((p) => {
                const active = p.code === selected
                const muted = region && region !== p.exam_region
                return {
                  name: p.name,
                  tooltip: { show: true, formatter: () => describe(p) },
                  itemStyle: {
                    areaColor: muted ? fill[0] : fill[regions.indexOf(p.exam_region || '')],
                    ...(active && {
                      borderWidth: 2,
                      borderColor: '#fff',
                      shadowColor: c.blue,
                      shadowBlur: 16,
                    }),
                  },
                  label: {
                    show:
                      active ||
                      (!muted &&
                        (!compact ||
                          ['XJ', 'XZ', 'QH', 'NM', 'SC', 'HL', 'YN', 'GD', 'SD', 'HN', 'GX'].includes(
                            p.code,
                          ))),
                    fontSize: active ? 13 : 11,
                    fontWeight: active ? 700 : 500,
                    color: '#fff',
                    textBorderColor: '#0e3059aa',
                    textBorderWidth: 2,
                    formatter: short(p.name),
                    offset:
                      current?.code === p.code
                        ? [0, 14]
                        : p.code === 'TJ'
                          ? [14, 6]
                          : p.code === 'BJ'
                            ? [0, -9]
                            : p.code === 'SH'
                              ? [13, 1]
                              : p.code === 'HE'
                                ? [-8, 8]
                                : [0, 0],
                  },
                }
              }),
          },
          series: [
            {
              type: 'effectScatter',
              coordinateSystem: 'geo',
              silent: true,
              symbolSize: 9,
              rippleEffect: { scale: 4, period: 3 },
              itemStyle: { color: '#fff', borderColor: c.blue, borderWidth: 2 },
              symbolOffset: [0, 0],
              data: points,
            },
          ],
        }
      },
      [provinces, centers, region, selected, user.province_code],
    ),
    (name) => {
      const p = provinces.find((p) => p.name === name)
      if (p) pick(p)
    },
  )
  return (
    <div
      className="china-map"
      ref={ref}
      role="img"
      aria-label="全国高考分卷地图，可缩放并点击省份，下方也可按省份选择"
    />
  )
}

function Tags({ items, common = [] }: { items: string[]; common?: string[] }) {
  return (
    <div className="row !gap-1.5">
      {items.map((t) => (
        <span className={'badge ' + (common.includes(t) ? 'teal' : '')} key={t}>
          <MathText text={t} />
        </span>
      ))}
    </div>
  )
}

function Compare({ pair, set }: { pair: ProvinceOut[]; set: (items: ProvinceOut[]) => void }) {
  const { provinces } = useWorkspace()
  const choose = (i: number, code: string) => {
    const p = provinces.find((x) => x.code === code)
    if (p) set(pair[1 - i].code === code ? [pair[1], pair[0]] : pair.map((x, j) => (j === i ? p : x)))
  }
  return (
    <section className="card compare">
      <div className="row justify-between mb-4">
        <h2 className="section-title row">
          <ArrowRightLeft size={19} className="text-brand" />
          双省考情对比
        </h2>
        <span className="muted text-xs">绿色为共同考点，灰色为各省特有考点</span>
      </div>
      <div className="pair">
        {pair.map((p, i) => (
          <select
            className="field"
            key={i}
            aria-label={i ? '对比省份乙' : '对比省份甲'}
            value={p.code}
            onChange={(e) => choose(i, e.target.value)}
          >
            <ProvinceOptions provinces={provinces} allLabel="全国通用" />
          </select>
        ))}
      </div>
      {(
        [
          ['exam_region', '考卷类型'],
          ['exam_mode', '选科模式'],
          ['textbook_version', '教材版本'],
        ] as const
      ).map(([key, label]) => (
        <div key={key} className="pair">
          {pair.map((p, i) => (
            <div key={i}>
              <small>{label}</small>
              {p[key] || '全国通用'}
            </div>
          ))}
        </div>
      ))}
      {subjects.map(([s, label, , style]) => {
        const shared = (pair[0].high_freq_topics[s] || []).filter((t) =>
          pair[1].high_freq_topics[s]?.includes(t),
        )
        return (
          <div key={s} className="pair">
            {pair.map((p, i) => (
              <div key={i}>
                <small>
                  {label} · 共同考点 {shared.length} 项
                </small>
                <p className="mb-3">
                  <MathText text={p[style]} />
                </p>
                <Tags items={p.high_freq_topics[s] || []} common={shared} />
              </div>
            ))}
          </div>
        )
      })}
    </section>
  )
}

export default function ProvincesHub({ onProfileSaved }: { onProfileSaved: (user: UserOut) => void }) {
  const { provinces, user, notify, navigate } = useWorkspace()
  const geo = useLoad(geography, [])
  const [params, setParams] = useSearchParams()
  const region = regions.find((r) => r === params.get('region')) || ''
  const query = params.get('q') || ''
  const [selection, select] = useState('')
  const [compare, setCompare] = useState<ProvinceOut[]>()
  const [busy, save] = useState(false)
  const [all, expand] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const comparator = useRef<HTMLDivElement>(null)
  const list = provinces.filter((p) => p.code !== 'ALL')
  const detail =
    provinces.find((p) => p.code === selection) ||
    list.find((p) => p.code === user.province_code) ||
    list[0] ||
    provinces[0]
  if (!detail) return <Empty title="暂无考区档案" />
  const peer = (p: ProvinceOut) =>
    list.find((x) => x.code === (p.code === 'ZJ' ? 'BJ' : 'ZJ')) || list.find((x) => x.code !== p.code) || p
  const pair = compare || [detail, peer(detail)]
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
    if (key === 'region' && value && value !== detail.exam_region)
      select(list.find((p) => p.exam_region === value)?.code || '')
  }
  function pick(p: ProvinceOut) {
    select(p.code)
    if (region && p.exam_region !== region) filter('region', '')
  }
  async function activate() {
    save(true)
    try {
      const { data } = await api.patch<UserOut>('/api/users/me/profile', { province_code: detail.code })
      onProfileSaved(data)
      notify('目标考区已更新为' + detail.name)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      save(false)
    }
  }
  const filtered = provinces.filter(
    (p) =>
      (!region || p.exam_region === region) &&
      [
        p.name,
        p.code,
        p.exam_region,
        p.exam_mode,
        p.textbook_version,
        ...Object.values(p.high_freq_topics).flat(),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const active = detail.code === user.province_code
  return (
    <div className="stack atlas">
      <div className="row justify-between">
        <h1>全国高考考情地图</h1>
        <button className="link" onClick={() => comparator.current?.scrollIntoView()}>
          <ArrowRightLeft size={16} />
          双省对比
        </button>
      </div>
      <div className="region-counts">
        {regions.map((r, i) => (
          <button
            key={r}
            style={{ '--accent': colors[i] } as React.CSSProperties}
            aria-pressed={region === r}
            onClick={() => filter('region', r === region ? '' : r)}
          >
            <span>
              {i ? <i /> : <Globe2 size={18} />}
              {r || '全国考区'}
            </span>
            <strong>
              {list.filter((p) => !r || p.exam_region === r).length}
              <small>省市</small>
            </strong>
          </button>
        ))}
      </div>
      <div className="atlas-stage" ref={stage}>
        <section className="card sky-panel">
          <div className="row justify-between">
            <h2 className="section-title">高考分卷分布</h2>
            <select
              className="field"
              aria-label="查看省份"
              value={detail.code}
              onChange={(e) => pick(provinces.find((p) => p.code === e.target.value)!)}
            >
              <ProvinceOptions provinces={provinces} allLabel="全国通用" />
            </select>
          </div>
          {geo.data ? (
            <MapView centers={geo.data} selected={detail.code} region={region} pick={pick} />
          ) : geo.loading ? (
            <Loading />
          ) : (
            <ErrorNotice error={geo.error} retry={geo.reload} />
          )}
          <footer className="row justify-between muted text-xs">
            <span className="row">
              <Target size={15} className="text-brand" />
              当前考区 · {short(provinces.find((x) => x.code === user.province_code)?.name || '全国通用')}
            </span>
            点击查看档案，滚轮或双指缩放
          </footer>
        </section>
        <article className="card province-detail">
          <div className="row justify-between">
            <h2 className="row text-xl">
              <MapPin size={21} className="text-brand" />
              {detail.name}
            </h2>
            <span
              className={'badge ' + ['', 'blue', 'teal', 'amber'][regions.indexOf(detail.exam_region || '')]}
            >
              {detail.exam_region || '全国通用'}
            </span>
          </div>
          <p className="mt-3">{detail.exam_mode}</p>
          <p className="muted text-xs row mt-1">
            <BookOpen size={15} />
            {detail.textbook_version}
          </p>
          {subjects.map(([s, label, Icon, style]) => (
            <section key={s}>
              <p>
                <strong>
                  <Icon size={16} />
                  {label}
                </strong>
                <MathText text={detail[style]} />
              </p>
              <Tags items={detail.high_freq_topics[s] || []} />
            </section>
          ))}
          <div className="row province-buttons">
            <button className={active ? 'btn' : 'btn primary'} disabled={busy || active} onClick={activate}>
              {active ? <Check /> : <Target />}
              {active ? '当前目标考区' : '设为我的目标考区'}
            </button>
            <button
              className="btn"
              onClick={() =>
                navigate(
                  (user.role === 'teacher' ? '/teacher/studio' : '/exams') +
                    '?province=' +
                    encodeURIComponent(detail.code),
                )
              }
            >
              直达本省试卷
              <ArrowRight />
            </button>
          </div>
          <div className="row justify-between mt-3">
            <button
              className="link text-xs"
              onClick={() => {
                setCompare([detail, pair[1].code === detail.code ? peer(detail) : pair[1]])
                comparator.current?.scrollIntoView()
              }}
            >
              <ArrowRightLeft size={15} />
              加入双省对比
            </button>
            <button
              className="link text-xs"
              onClick={() =>
                askCopilot(
                  '请依据' +
                    detail.name +
                    '的' +
                    detail.exam_mode +
                    '，结合' +
                    Object.values(detail.high_freq_topics).flat().join('、') +
                    '，给出三科复习策略。',
                )
              }
            >
              <Sparkles size={15} />问 AI 助教
            </button>
          </div>
        </article>
      </div>
      <div ref={comparator}>
        <Compare pair={pair} set={setCompare} />
      </div>
      <section className="stack">
        <div className="row justify-between">
          <h2 className="section-title">考情档案 · {filtered.length}</h2>
          <label className="relative">
            <Search className="absolute left-3 top-3 muted" size={16} />
            <input
              className="field !pl-9"
              type="search"
              aria-label="搜索考区"
              placeholder="搜索考区、教材或考点"
              value={query}
              onChange={(e) => filter('q', e.target.value)}
            />
          </label>
        </div>
        <div className="archive">
          {filtered.slice(0, all ? undefined : 8).map((p) => (
            <button
              key={p.code}
              className="card"
              onClick={() => {
                pick(p)
                stage.current?.scrollIntoView()
              }}
            >
              <b>{short(p.name)}</b>
              <small>{p.exam_region || '全国通用'}</small>
            </button>
          ))}
        </div>
        {!filtered.length ? (
          <Empty title="没有匹配的考情档案" />
        ) : (
          filtered.length > 8 && (
            <button className="link self-center" onClick={() => expand(!all)}>
              {all ? '收起' : '展开全部档案'}
              <ChevronDown size={16} />
            </button>
          )
        )}
      </section>
    </div>
  )
}
