import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Atom,
  BookOpen,
  Check,
  FlaskConical,
  Globe2,
  MapPin,
  Search,
  Sigma,
} from 'lucide-react'
import { api, errorMessage } from './api'
import type { ProvinceOut, UserOut, UserProfileUpdate } from './types'
import { Empty, ErrorNotice, MathText, Modal, PageTitle, useWorkspace } from './ui'

const REGIONS = [
  { id: '', label: '全部考区' },
  { id: '新课标 I 卷', label: '新课标 I 卷' },
  { id: '新课标 II 卷', label: '新课标 II 卷' },
  { id: '自主命题', label: '自主命题' },
] as const

const SUBJECT_META = [
  { key: 'math', name: '数学', styleKey: 'math_style', Icon: Sigma },
  { key: 'physics', name: '物理', styleKey: 'physics_style', Icon: Atom },
  { key: 'chemistry', name: '化学', styleKey: 'chemistry_style', Icon: FlaskConical },
] as const

function shortLabel(name: string) {
  return name.split(/[（(]/)[0]
}

function regionBadgeClass(examRegion?: string) {
  if (examRegion === '新课标 I 卷') return 'badge blue'
  if (examRegion === '新课标 II 卷') return 'badge teal'
  if (examRegion === '自主命题') return 'badge rose'
  return 'badge'
}

export default function ProvincesHub({
  onProfileSaved,
}: {
  onProfileSaved: (next: UserOut) => void
}) {
  const { user, provinces, navigate, notify } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const region = params.get('region') || ''
  const query = params.get('q') || ''
  const [detail, setDetail] = useState<ProvinceOut>()
  const [savingCode, setSavingCode] = useState('')
  const [saveError, setSaveError] = useState('')
  const isTeacher = user.role === 'teacher'

  function updateFilter(changes: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  const regionCounts = useMemo(() => {
    const counts = { total: 0, i: 0, ii: 0, auto: 0 }
    for (const p of provinces) {
      if (p.code === 'ALL') continue
      counts.total += 1
      if (p.exam_region === '新课标 I 卷') counts.i += 1
      else if (p.exam_region === '新课标 II 卷') counts.ii += 1
      else if (p.exam_region === '自主命题') counts.auto += 1
    }
    return counts
  }, [provinces])

  const filtered = useMemo(() => {
    const kw = query.trim().toLowerCase()
    return provinces.filter((p) => {
      if (region && p.exam_region !== region) return false
      if (!kw) return true
      const topics = Object.values(p.high_freq_topics || {}).flat().join(' ').toLowerCase()
      return (
        p.name.toLowerCase().includes(kw) ||
        p.code.toLowerCase().includes(kw) ||
        (p.exam_region || '').toLowerCase().includes(kw) ||
        p.exam_mode.toLowerCase().includes(kw) ||
        p.textbook_version.toLowerCase().includes(kw) ||
        topics.includes(kw)
      )
    })
  }, [provinces, region, query])

  async function selectProvince(code: string, name: string): Promise<boolean> {
    if (savingCode) return false
    setSavingCode(code)
    setSaveError('')
    try {
      const payload: UserProfileUpdate = { province_code: code }
      const { data } = await api.patch<UserOut>('/api/users/me/profile', payload)
      onProfileSaved(data)
      notify(`已将目标考区切换为：${shortLabel(name)}`)
      return true
    } catch (e) {
      const msg = errorMessage(e)
      setSaveError(msg)
      notify(msg, 'error')
      return false
    } finally {
      setSavingCode('')
    }
  }

  return (
    <div className="stack">
      <PageTitle
        title="全国 31 省市高考考情中心"
        description="完整覆盖全国 31 个省级行政区与全国通用课标考情：新高考选科模式、教材版本、数理化命题特点与高频考点一键切换。"
      />

      <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <button
          type="button"
          aria-pressed={region === ''}
          className={'card text-left transition ' + (region === '' ? 'border-brand ring-1 ring-brand/20' : '')}
          onClick={() => updateFilter({ region: '' })}
        >
          <div className="muted text-xs">全国覆盖省份</div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <strong className="text-2xl tabular-nums">{regionCounts.total}</strong>
            <span className="muted text-xs">省市 + 全国通用</span>
          </div>
        </button>
        <button
          type="button"
          aria-pressed={region === '新课标 I 卷'}
          className={
            'card text-left transition ' +
            (region === '新课标 I 卷' ? 'border-brand ring-1 ring-brand/20' : '')
          }
          onClick={() => updateFilter({ region: '新课标 I 卷' })}
        >
          <div className="muted text-xs">新课标 I 卷考区</div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <strong className="text-2xl tabular-nums text-brand">{regionCounts.i}</strong>
            <span className="muted text-xs">省（粤苏鲁浙闽鄂湘冀等）</span>
          </div>
        </button>
        <button
          type="button"
          aria-pressed={region === '新课标 II 卷'}
          className={
            'card text-left transition ' +
            (region === '新课标 II 卷' ? 'border-brand ring-1 ring-brand/20' : '')
          }
          onClick={() => updateFilter({ region: '新课标 II 卷' })}
        >
          <div className="muted text-xs">新课标 II 卷考区</div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <strong className="text-2xl tabular-nums text-mastery">{regionCounts.ii}</strong>
            <span className="muted text-xs">省市（川渝陕辽吉黑晋等）</span>
          </div>
        </button>
        <button
          type="button"
          aria-pressed={region === '自主命题'}
          className={
            'card text-left transition ' + (region === '自主命题' ? 'border-brand ring-1 ring-brand/20' : '')
          }
          onClick={() => updateFilter({ region: '自主命题' })}
        >
          <div className="muted text-xs">自主命题考区</div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <strong className="text-2xl tabular-nums text-wrong">{regionCounts.auto}</strong>
            <span className="muted text-xs">直辖市（京、沪、津）</span>
          </div>
        </button>
      </section>

      <section className="card">
        <div className="row justify-between gap-3">
          <div className="subjects" role="group" aria-label="按考卷类型筛选">
            {REGIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={region === item.id}
                onClick={() => updateFilter({ region: item.id })}
              >
                {item.label}
              </button>
            ))}
          </div>
          <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search size={16} className="muted pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              className="field w-full !pl-9"
              aria-label="搜索省份、教材或高频考点"
              placeholder="搜索省份名称、代码、教材或高频考点…"
              value={query}
              onChange={(e) => updateFilter({ q: e.target.value })}
            />
          </label>
        </div>
        {saveError && (
          <div className="mt-4">
            <ErrorNotice error={saveError} />
          </div>
        )}
      </section>

      {!filtered.length ? (
        <section className="card">
          <Empty title="没有匹配的省份考情" description="请更换关键词或切换到全部考区。" />
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => {
            const active = user.province_code === p.code
            const topics = [
              ...(p.high_freq_topics?.math?.slice(0, 2) ?? []),
              ...(p.high_freq_topics?.physics?.slice(0, 1) ?? []),
              ...(p.high_freq_topics?.chemistry?.slice(0, 1) ?? []),
            ]
            return (
              <article
                key={p.code}
                className={
                  'card flex flex-col justify-between gap-4 transition ' +
                  (active ? 'border-brand ring-1 ring-brand/20' : '')
                }
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="flex items-center gap-2 text-base font-semibold">
                        <MapPin size={16} className={active ? 'text-brand' : 'muted'} />
                        <span>{p.name}</span>
                      </h2>
                      <p className="muted mt-1 text-xs">{p.exam_mode}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className={regionBadgeClass(p.exam_region)}>{p.exam_region || '全国通用'}</span>
                      {active && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-brand">
                          <Check size={13} />
                          当前考区
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="flex items-start gap-1.5 rounded-lg bg-paper px-3 py-2 text-xs leading-5 text-ink">
                    <BookOpen size={14} className="muted mt-0.5 shrink-0" />
                    <span>{p.textbook_version}</span>
                  </p>

                  <p className="muted line-clamp-2 text-xs leading-5">
                    <strong className="text-ink">数学：</strong>
                    {p.math_style}
                  </p>

                  {topics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {topics.map((t) => (
                        <span key={t} className="badge">
                          <MathText text={t} />
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="row justify-between border-t border-line pt-3">
                  <button type="button" className="link text-xs" onClick={() => setDetail(p)}>
                    <Globe2 size={14} />
                    三科考情详情
                  </button>
                  <div className="row gap-2">
                    {!isTeacher && (
                      <button
                        type="button"
                        className="btn ghost text-xs"
                        onClick={() => navigate('/exams?province=' + encodeURIComponent(p.code))}
                      >
                        本省试卷
                        <ArrowRight size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={active ? 'btn' : 'btn primary'}
                      disabled={active || Boolean(savingCode)}
                      onClick={() => void selectProvince(p.code, p.name)}
                    >
                      {active ? '已启用' : savingCode === p.code ? '切换中…' : '设为考区'}
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </section>
      )}

      {detail && (
        <Modal wide title={`${detail.name} · 数理化高考考情档案`} onClose={() => setDetail(undefined)}>
          <div className="stack">
            <div className="space-y-2 rounded-xl bg-paper p-4">
              <div className="row justify-between">
                <span className={regionBadgeClass(detail.exam_region)}>
                  {detail.exam_region || '全国通用'}
                </span>
                <span className="muted text-xs">考区代码：{detail.code}</span>
              </div>
              <p className="flex items-start gap-2 font-semibold">
                <MapPin size={17} className="mt-0.5 shrink-0 text-brand" />
                {detail.exam_mode}
              </p>
              <p className="muted flex items-start gap-2 text-sm">
                <BookOpen size={17} className="mt-0.5 shrink-0" />
                {detail.textbook_version}
              </p>
            </div>

            {SUBJECT_META.map(({ key, name, styleKey, Icon }) => (
              <section key={key} className="space-y-2.5 border-b border-line pb-4 last:border-0 last:pb-0">
                <h3 className="flex items-center gap-2 text-base font-semibold">
                  <Icon size={18} className="text-mastery" />
                  高中{name}命题风格与高频考点
                </h3>
                <p className="leading-7 text-ink">
                  <MathText text={detail[styleKey]} />
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(detail.high_freq_topics?.[key] ?? []).map((topic) => (
                    <span key={topic} className="badge blue">
                      <MathText text={topic} />
                    </span>
                  ))}
                </div>
              </section>
            ))}

            {saveError && <ErrorNotice error={saveError} />}

            <div className="row justify-end border-t border-line pt-4">
              {!isTeacher && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const code = detail.code
                    setDetail(undefined)
                    navigate('/exams?province=' + encodeURIComponent(code))
                  }}
                >
                  查看适配试卷
                  <ArrowRight size={15} />
                </button>
              )}
              <button
                type="button"
                className="btn primary"
                disabled={user.province_code === detail.code || Boolean(savingCode)}
                onClick={async () => {
                  const target = detail
                  const ok = await selectProvince(target.code, target.name)
                  if (ok) setDetail(undefined)
                }}
              >
                <Check size={16} />
                {user.province_code === detail.code
                  ? '当前已启用该考区'
                  : savingCode === detail.code
                    ? '切换中…'
                    : '设为我的目标考区'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
