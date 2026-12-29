import { useCallback, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { use, registerMap } from 'echarts/core'
import { GeoComponent } from 'echarts/components'
import { ScatterChart, MapChart } from 'echarts/charts'
import {
  ArrowRight,
  ArrowRightLeft,
  Atom,
  BookOpen,
  Check,
  ChevronDown,
  FlaskConical,
  MapPin,
  Search,
  Sigma,
  MessageCircle,
  Target,
} from 'lucide-react'
import { api, errorMessage } from './api'
import { askCopilot } from './CopilotDrawer'
import { SearchCombobox } from './design'
import { palette, usePlot } from './plot'
import { Empty, ErrorNotice, Loading, MathText, useLoad, useWorkspace } from './ui'
import type { ProvinceOut, UserOut } from './types'
import { FolioFigure } from './design/FolioFigure'
import './atlas.css'

use([GeoComponent, MapChart, ScatterChart])

const regions = ['', '新课标 I 卷', '新课标 II 卷', '自主命题']
const paper = {
  fill: ['#E7E1D5', '#B3C4CE', '#BDCBBA', '#DCC8A7'],
  line: '#8D806B', outline: '#23486A', ink: '#403D35', pin: '#B67822',
}
const lamp = {
  fill: ['#34312C', '#354A5C', '#344E45', '#5C4A33'],
  line: '#6F6555', outline: '#A2C5DE', ink: '#ECE4D4', pin: '#E1B564',
}
const pinyin: Record<string, string> = {
  GD: 'guangdong', ZJ: 'zhejiang', JS: 'jiangsu', SD: 'shandong', FJ: 'fujian', HB: 'hubei',
  HN: 'hunan', HE: 'hebei', HA: 'henan', JX: 'jiangxi', AH: 'anhui', LN: 'liaoning',
  CQ: 'chongqing', HI: 'hainan', HL: 'heilongjiang', JL: 'jilin', GS: 'gansu', GZ: 'guizhou',
  GX: 'guangxi', SC: 'sichuan', SN: 'shaanxi shanxi', SX: 'shanxi', YN: 'yunnan',
  NM: 'neimenggu', NX: 'ningxia', QH: 'qinghai', XJ: 'xinjiang', XZ: 'xizang',
  BJ: 'beijing', SH: 'shanghai', TJ: 'tianjin', ALL: 'quanguo',
}
function provinceOptions(provinces: ProvinceOut[]) {
  return provinces.map((p) => ({
    value: p.code,
    label: p.code === 'ALL' ? '全国通用' : p.name,
    group: p.code === 'ALL' ? undefined : p.exam_region,
    keywords: [pinyin[p.code] || ''],
  }))
}
const offsets: Record<string, [number, number]> = {
  JS: [10, -4], SH: [15, 3], BJ: [-3, -11], TJ: [16, 1], HE: [-4, 2], AH: [-2, 4],
  ZJ: [6, 4], NM: [0, 4], CQ: [0, 2], HA: [-2, 0], SX: [-5, 5],
  NX: [-2, -4], GX: [-4, 1], GD: [4, 1], SN: [-3, 1],
}
// Place the target's label on the side with room between neighbouring names.
function pinSide(code: string, compact: boolean) {
  if (compact) {
    if (['GX', 'SX', 'SN'].includes(code)) return 'bottom'
    if (['HE', 'HN', 'NM', 'YN'].includes(code)) return 'top'
    return 'right'
  }
  if (['GZ', 'SC', 'GS', 'YN'].includes(code)) return 'left'
  if (['AH', 'HB', 'SN', 'SX', 'GX'].includes(code)) return 'bottom'
  if (['BJ', 'HE', 'JX', 'HN', 'CQ', 'NX', 'NM'].includes(code)) return 'top'
  return 'right'
}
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
const short = (name: string) => name.split('（')[0].replace(/(壮族|回族|维吾尔)?自治区$|特别行政区$|[省市]$/, '')
// Imported profiles sometimes use a short name while the map uses the administrative name.
function geoName(centers: Centers, name: string) {
  return centers[name] ? name : Object.keys(centers).find(key=>short(key)===short(name)) || name
}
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
      (width: number, height: number) => {
        const c = palette()
        const current = provinces.find((p) => p.code === user.province_code)
        const pin = current && geoName(centers, current.name)
        const points = pin && centers[pin] ? [{ name: pin, value: centers[pin] }] : []
        const span = Math.min(width, height)
        const compact = span < 410
        const colors = c.dark || document.documentElement.dataset.theme === 'night-lamp' ? lamp : paper
        const { fill, outline, ink } = colors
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
            itemStyle: { areaColor: fill[0], borderColor: colors.line, borderWidth: 0.85 },
            emphasis: {
              itemStyle: { borderColor: outline, borderWidth: 1.6 },
              label: { show: false },
            },
            regions: provinces
              .filter((p) => p.code !== 'ALL')
              .map((p) => {
                const active = p.code === selected
                const muted = Boolean(region && region !== p.exam_region)
                const pinned = current?.code === p.code && points.length > 0
                const areaColor = muted ? fill[0] : fill[regions.indexOf(p.exam_region || '')] ?? fill[0]
                const label = {
                  color: ink,
                  fontSize: active ? 12 : span < 485 ? 10 : 11,
                  fontWeight: active ? 700 : 500,
                  formatter: short(p.name),
                  offset: p.code === 'HE' && (current?.code === 'BJ' || current?.code === 'TJ')
                    ? [-3, 14] : offsets[p.code] ?? [0, 0],
                  textBorderWidth: 0,
                }
                return {
                  name: geoName(centers, p.name),
                  tooltip: { show: true, formatter: () => describe(p) },
                  itemStyle: {
                    areaColor,
                    ...(active && { borderWidth: 2.2, borderColor: outline }),
                  },
                  label: {
                    ...label,
                    show: !pinned && (active || (!muted && (!compact ||
                      ['XJ', 'XZ', 'QH', 'NM', 'SC', 'HL', 'YN', 'GD', 'SD', 'GX'].includes(p.code)))),
                  },
                  emphasis: {
                    label: { ...label, show: !pinned },
                    itemStyle: { areaColor, borderColor: outline, borderWidth: active ? 2.2 : 1.6 },
                  },
                }
              }),
          },
          series: [
            {
              type: 'scatter',
              coordinateSystem: 'geo',
              silent: true,
              animation: false,
              symbolSize: 7,
              itemStyle: { color: colors.pin, borderColor: outline, borderWidth: 1.4, opacity: 1 },
              // Anchor the target's only label to the dot so they stay separate at every zoom.
              label: {
                show: true,
                position: pinSide(current?.code || '', compact),
                distance: 5,
                offset: current?.code === 'JS' ? [2, -5] : [0, 0],
                color: ink,
                fontWeight: 600,
                fontSize: span < 485 ? 11 : 12,
                formatter: current ? short(current.name) : '',
              },
              data: points,
            },
          ],
        }
      },
      [provinces, centers, region, selected, user.province_code],
    ),
    (name) => {
      const p = provinces.find((p) => geoName(centers,p.name) === name)
      if (p) pick(p)
    },
  )
  return (
    <div
      className="china-map"
      ref={ref}
      role="img"
      aria-label="全国高考分卷地图，可缩放并点击省份，也可通过上方搜索框选择省份"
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

const TOPIC_SPLIT_RE = /[\s、，,。；;·/／+&＆()（）【】\[\]与和及的]+/

function topicTokens(raw: string): string[] {
  const cleaned = raw.trim().toLowerCase()
  if (!cleaned) return []
  const parts = cleaned.split(TOPIC_SPLIT_RE).filter((part) => part.length >= 2)
  if (!parts.length) return [cleaned]
  return parts
}

function topicsOverlap(a: string, b: string): boolean {
  const na = a.trim().toLowerCase()
  const nb = b.trim().toLowerCase()
  if (!na || !nb) return false
  if (na === nb) return true
  if ((na.length >= 2 && nb.includes(na)) || (nb.length >= 2 && na.includes(nb))) return true
  const ta = topicTokens(na)
  const tb = topicTokens(nb)
  for (const wa of ta) {
    for (const wb of tb) {
      if (wa === wb || (wa.length >= 2 && wb.includes(wa)) || (wb.length >= 2 && wa.includes(wb))) {
        return true
      }
    }
  }
  return false
}

function Compare({ pair, set }: { pair: ProvinceOut[]; set: (items: ProvinceOut[]) => void }) {
  const { provinces } = useWorkspace()
  const choose = (i: number, code: string) => {
    const p = provinces.find((x) => x.code === code)
    if (p) set(pair[1 - i].code === code ? [pair[1], pair[0]] : pair.map((x, j) => (j === i ? p : x)))
  }
  return (
    <section className="compare">
      <div className="row justify-between mb-4">
        <h2 className="section-title row">
          <ArrowRightLeft size={19} className="text-brand" />
          双省考情对比
        </h2>
        <span className="muted text-caption">绿色标出两省共同考点</span>
      </div>
      <div className="pair">
        {pair.map((p, i) => (
          <SearchCombobox
            key={i}
            ariaLabel={i ? '对比省份乙' : '对比省份甲'}
            searchPlaceholder="输入省名或拼音"
            value={p.code}
            align={i ? 'end' : 'start'}
            options={provinceOptions(provinces.filter(p=>p.code!=='ALL'))}
            onChange={(code) => choose(i, code)}
          />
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
        const leftItems = pair[0].high_freq_topics[s] || []
        const rightItems = pair[1].high_freq_topics[s] || []
        const sharedLeft = leftItems.filter((t) => rightItems.some((r) => topicsOverlap(t, r)))
        const sharedRight = rightItems.filter((t) => leftItems.some((l) => topicsOverlap(t, l)))
        const sharedCount = Math.min(sharedLeft.length, sharedRight.length)
        return (
          <div key={s} className="pair">
            {pair.map((p, i) => (
              <div key={i}>
                <small>
                  {label} · 共同考点 {sharedCount} 项
                </small>
                <p className="mb-3">
                  <MathText text={p[style]} />
                </p>
                <Tags items={p.high_freq_topics[s] || []} common={i === 0 ? sharedLeft : sharedRight} />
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
  const selection = params.get('area')
  const [busy, save] = useState(false)
  const [all, expand] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const comparator = useRef<HTMLDivElement>(null)
  const list = provinces.filter((p) => p.code !== 'ALL')
  const eligible = region ? list.filter((p) => p.exam_region === region) : list
  const detail =
    eligible.find((p) => p.code === selection) ||
    eligible.find((p) => p.code !== 'ALL' && p.code === user.province_code) ||
    eligible.find((p) => p.code !== 'ALL') ||
    list[0] ||
    provinces[0]
  if (!list.length || !detail) return <Empty title="暂无考区档案" description="可在考区设置中选择全国通用。" />
  const peer = (p: ProvinceOut) =>
    list.find((x) => x.code === (p.code === 'ZJ' ? 'BJ' : 'ZJ')) || list.find((x) => x.code !== p.code) || p
  const [left, right] = (params.get('compare') || '').split(',')
  const first = list.find(p=>p.code===left)
  const second = list.find(p=>p.code===right)
  const pair = first && second && first !== second ? [first,second] : [detail,peer(detail)]
  function setCompare(items: ProvinceOut[]) {
    const next = new URLSearchParams(params)
    next.set('compare',items.map(p=>p.code).join(','))
    setParams(next, {replace:true})
  }
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key === 'region' && value && value !== detail.exam_region) next.delete('area')
    setParams(next, { replace: true })
  }
  function pick(p: ProvinceOut) {
    const next = new URLSearchParams(params)
    next.set('area',p.code)
    if (region && p.exam_region !== region) next.delete('region')
    setParams(next,{replace:true})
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
  const filtered = list.filter(
    (p) =>
      (!region || p.exam_region === region) &&
      [
        p.name,
        p.code,
        pinyin[p.code],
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
      <nav className="atlas-trail" aria-label="面包屑">
        <Link to="/explore">探索</Link><span aria-hidden="true">/</span><span aria-current="page">考情图册</span>
      </nav>
      <div className="folio-heading">
        <FolioFigure instrument="globe"/>
        <h1>全国高考考情地图</h1>
        <button className="link" disabled={list.length<2} onClick={() => comparator.current?.scrollIntoView()}>
          <ArrowRightLeft size={16} />
          双省对比
        </button>
      </div>
      <div className="region-counts" role="group" aria-label="按考卷筛选">
        {regions.map((r, i) => (
          <button
            key={r}
            disabled={Boolean(r && !list.some(p=>p.exam_region===r))}
            style={{ '--day': paper.fill[i], '--night': lamp.fill[i] } as React.CSSProperties}
            aria-pressed={region === r}
            onClick={() => filter('region', r === region ? '' : r)}
          >
            {i > 0 && <i aria-hidden="true" />}
            {r || '全部'}
            <strong>{list.filter((p) => !r || p.exam_region === r).length}</strong>
          </button>
        ))}
      </div>
      <div className="atlas-stage" ref={stage}>
        <section className="atlas-plate">
          <div className="row justify-between">
            <h2 className="section-title">高考分卷分布</h2>
            <SearchCombobox
              ariaLabel="查看省份"
              size="sm"
              align="end"
              searchPlaceholder="输入省名或拼音"
              value={detail.code}
              options={provinceOptions(list)}
              onChange={(code) => {
                const province = provinces.find((p) => p.code === code)
                if (province) pick(province)
              }}
            />
          </div>
          {geo.data ? (
            <MapView centers={geo.data} selected={detail.code} region={region} pick={pick} />
          ) : geo.loading ? (
            <Loading />
          ) : (
            <ErrorNotice error={geo.error} retry={geo.reload} />
          )}
          <footer className="row justify-between muted text-caption">
            <span className="row">
              <Target size={15} className="text-brand" />
              当前考区 · {short(provinces.find((x) => x.code === user.province_code)?.name || '全国通用')}
            </span>
            点击查看档案，滚轮或双指缩放
          </footer>
        </section>
        <article className="province-detail">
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
          <p className="muted text-caption row mt-1">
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
                <MathText text={detail[style] || (detail.high_freq_topics[s]?.length ? '' : '暂无考点说明')} />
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
              className="link text-caption"
              disabled={list.length<2 || detail.code === 'ALL'}
              onClick={() => {
                setCompare([detail, pair[1].code === detail.code ? peer(detail) : pair[1]])
                comparator.current?.scrollIntoView()
              }}
            >
              <ArrowRightLeft size={15} />
              加入双省对比
            </button>
            <button
              className="link text-caption"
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
              <MessageCircle size={15} />问 AI 助教
            </button>
          </div>
        </article>
      </div>
      <div ref={comparator}>
        {list.length>1 ? <Compare pair={pair} set={setCompare} /> :
          <p className="folio-status">至少收录两个省份后，可对比考卷、教材和共同考点。</p>}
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
              aria-pressed={detail.code === p.code}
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
          <div><Empty motif="lens" title="没有匹配的考情档案" />
            <div className="folio-empty-action"><button onClick={()=>{
              const next=new URLSearchParams(params)
              next.delete('q')
              next.delete('region')
              setParams(next,{replace:true})
            }}>清除搜索和筛选</button></div></div>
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
