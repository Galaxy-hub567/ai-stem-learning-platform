import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  FlaskConical,
  Grid2x2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react'
import { api, errorMessage } from './api'
import {
  PageTitle,
  Modal,
  ProvinceOptions,
  useWorkspace,
  useLoad,
  ErrorNotice,
  Empty,
  Loading,
  MathText,
  plainMathLabel,
} from './ui'
import type { ClassroomCreateRequest, ClassroomOut } from './types'
import { subjects } from './student/Practice'

interface Detail extends ClassroomOut {
  members: {
    student_id: string
    display_name: string
    submission_count: number
    avg_accuracy_pct: number | null
    unmastered_wrongs: number
  }[]
  class_weak_points: { knowledge_point: string; student_wrong_count: number }[]
}

interface HeatmapConcept {
  key: string
  label: string
  subject: string
  misconception_students: number
  learning_students: number
  mastered_students: number
  total_wrongs: number
  risk_score: number
  severity: 'high' | 'medium' | 'low'
}

interface HeatmapCell {
  concept_key: string
  state: 0 | 1 | 2 | 3
  state_label: string
  wrongs: number
  transfer_verified: boolean
}

interface HeatmapAssignment {
  id: number
  classroom_id: number
  share_slug: string
  share_url: string
  title: string
  subject: string
  artifact_kind: string
  teacher_verified: boolean
  instructions: string
  forked_students: number
  total_students: number
  created_at: string
}

interface HeatmapPayload {
  classroom_id: number
  classroom_name: string
  concepts: HeatmapConcept[]
  matrix: {
    student_id: string
    display_name: string
    grade: string
    cells: HeatmapCell[]
  }[]
  assignments: HeatmapAssignment[]
  summary: {
    student_count: number
    concept_count: number
    high_risk_concepts: number
    avg_mastery_pct: number
  }
}

interface GalleryOption {
  slug: string
  title: string
  subject: string
  teacher_verified: boolean
}

const pct = (n?: number | null) => (n == null ? '暂无成绩' : n + '%')
const path = '/api/classrooms'
const subjectName: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
  all: '综合',
}

function cellTone(state: 0 | 1 | 2 | 3) {
  if (state === 1) {
    return {
      bg: 'rgba(201, 106, 66, 0.16)',
      border: 'rgba(201, 106, 66, 0.45)',
      color: '#B54E28',
      text: '误区',
    }
  }
  if (state === 2) {
    return {
      bg: 'rgba(212, 154, 58, 0.16)',
      border: 'rgba(212, 154, 58, 0.42)',
      color: '#9A6B16',
      text: '探究中',
    }
  }
  if (state === 3) {
    return {
      bg: 'rgba(45, 106, 91, 0.16)',
      border: 'rgba(45, 106, 91, 0.42)',
      color: '#2D6A5B',
      text: '已掌握',
    }
  }
  return {
    bg: 'var(--surface-2)',
    border: 'var(--line)',
    color: 'var(--muted)',
    text: '—',
  }
}

function sanitizeClassCopy(raw: string): string {
  return (raw ?? '')
    .replace(/内置示范班级（邀请码\s*[A-Z0-9]+）[，,]?\s*/g, '班级学习空间：')
    .replace(/内置示范班级/g, '教学班级')
    .replace(/POE-T\s*迁移证据/gi, '课堂推演与迁移记录')
    .replace(/POE-T\s*迁移检验/gi, '课堂推演与迁移检验')
    .replace(/POE-T\s*深度讲解/gi, '分步精讲')
    .replace(/POE-T\s*探究/gi, '书房推演')
    .replace(/\bPOE-T\b/gi, '课堂推演')
}

export default function Classes({ embedded = false }: { embedded?: boolean }) {
  const { user, provinces, notify } = useWorkspace()
  const navigate = useNavigate()
  const teacher = user.role === 'teacher'
  const [id, select] = useState<number>()
  const [creating, open] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [assignSlug, setAssignSlug] = useState('')
  const [assignNote, setAssignNote] = useState('')
  const [code, enter] = useState('')
  const [busy, wait] = useState(false)
  const [forkingSlug, setForkingSlug] = useState('')
  const [error, fail] = useState('')
  const [selectedCell, setSelectedCell] = useState<{
    student: string
    concept: string
    label: string
  } | null>(null)

  const list = useLoad(async () => (await api.get<ClassroomOut[]>(path)).data, [])
  const selected = list.data?.find((c) => c.id === id) ?? list.data?.[0]
  const detail = useLoad(
    async () => (selected ? (await api.get<Detail>(path + '/' + selected.id)).data : undefined),
    [selected?.id],
  )
  const heatmap = useLoad(
    async () =>
      selected ? (await api.get<HeatmapPayload>(path + '/' + selected.id + '/heatmap')).data : undefined,
    [selected?.id],
  )
  const galleryCards = useLoad(
    async () =>
      teacher && assigning
        ? (await api.get<{ items: GalleryOption[] }>('/api/shares/gallery?sort=featured')).data.items
        : [],
    [teacher, assigning],
  )

  const room = detail.data
  const mapData = heatmap.data

  function reload() {
    list.reload()
    detail.reload()
    heatmap.reload()
  }

  async function save(body: ClassroomCreateRequest | { invite_code: string }) {
    wait(true)
    fail('')
    try {
      const { data } = await api.post<ClassroomOut>(path + (teacher ? '' : '/join'), body)
      select(data.id)
      list.reload()
      detail.reload()
      heatmap.reload()
      enter('')
      open(false)
      notify(teacher ? '班级已创建' : '已加入班级')
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }

  async function remove(student?: Detail['members'][number]) {
    if (!room) return
    const action = teacher ? (student ? '移出 ' + student.display_name : '解散班级') : '退出班级'
    if (!confirm('确认' + action + '？\n' + room.name + ' · 此操作无法撤销。')) return
    wait(true)
    try {
      const member = teacher ? student?.student_id : user.id
      await api.delete(path + '/' + room.id + (member ? '/members/' + encodeURIComponent(member) : ''))
      list.reload()
      if (student) {
        detail.reload()
        heatmap.reload()
      } else {
        select(undefined)
      }
      notify(action + '成功')
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      wait(false)
    }
  }

  async function submitAssignment(e: React.FormEvent) {
    e.preventDefault()
    if (!room) return
    const chosenSlug = assignSlug || galleryCards.data?.[0]?.slug || ''
    if (!chosenSlug) return
    wait(true)
    try {
      await api.post(`${path}/${room.id}/assignments`, {
        share_slug: chosenSlug,
        instructions: assignNote.trim(),
      })
      notify('已布置互动实验到班级')
      setAssigning(false)
      setAssignNote('')
      setAssignSlug('')
      heatmap.reload()
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      wait(false)
    }
  }

  async function removeAssignment(aid: number) {
    if (!room || !confirm('确认撤回该班级互动实验任务？')) return
    wait(true)
    try {
      await api.delete(`${path}/${room.id}/assignments/${aid}`)
      notify('已撤回实验任务')
      heatmap.reload()
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      wait(false)
    }
  }

  async function forkAssignment(a: HeatmapAssignment) {
    if (forkingSlug) return
    setForkingSlug(a.share_slug)
    try {
      const { data } = await api.post<{ session_id: number }>(`/api/shares/${a.share_slug}/fork`)
      notify(`已复刻「${plainMathLabel(a.title)}」，进入讲堂实操…`)
      navigate(`/learn/${data.session_id}`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setForkingSlug('')
    }
  }

  const pageHeading = teacher ? '班级管理与共性误区热力图' : '我的班级与互动实验'
  const pageDescription = teacher
    ? '班级学情看板：实时聚合错题及课堂推演与迁移记录，精准定位全班共性误区并一键派发交互实验。'
    : '输入老师提供的 6 位班级邀请码加入班级，同步查看互动实验任务与个人知识掌握进度。'

  const headerActions = (
    <>
      <button className="btn" onClick={reload}>
        <RefreshCw />
        刷新
      </button>
      {teacher ? (
        <button
          className="btn primary"
          onClick={() => {
            fail('')
            open(true)
          }}
        >
          创建班级
        </button>
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void save({ invite_code: code })
          }}
        >
          <input
            className="field w-36"
            required
            pattern="[A-Z0-9]{6}"
            placeholder="6 位邀请码"
            aria-label="班级邀请码"
            maxLength={6}
            value={code}
            onChange={(e) => enter(e.target.value.trim().toUpperCase())}
          />
          <button disabled={busy} className="btn primary">
            加入班级
          </button>
        </form>
      )}
    </>
  )

  return (
    <div className="stack pb-12 md:pb-4">
      {embedded ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2
              className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink,#1B1A17)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              {pageHeading}
            </h2>
            <p className="m-0 text-[13.5px] text-[var(--muted,#7B7263)]">
              {pageDescription}
            </p>
          </div>
          <div className="row">{headerActions}</div>
        </div>
      ) : (
        <PageTitle title={pageHeading} description={pageDescription}>
          {headerActions}
        </PageTitle>
      )}

      {creating && (
        <Modal
          title="创建班级"
          onClose={() => {
            if (!busy) {
              open(false)
              fail('')
            }
          }}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const fields = new FormData(e.currentTarget)
              void save({
                name: String(fields.get('name')).trim(),
                subject: fields.get('subject') as ClassroomCreateRequest['subject'],
                grade: fields.get('grade') as ClassroomCreateRequest['grade'],
                province_code: String(fields.get('province_code')),
                description: String(fields.get('description')),
              })
            }}
          >
            <label>
              班级名称
              <input
                name="name"
                autoFocus
                required
                minLength={2}
                maxLength={128}
                className="field w-full"
                placeholder="如 高三（1）班"
              />
            </label>
            <label>
              学科
              <select className="field w-full" name="subject">
                <option value="all">数理化综合</option>
                {Object.entries(subjects).map(([s, t]) => (
                  <option key={s} value={s}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              年级
              <select name="grade" className="field w-full" defaultValue="高三">
                {['高一', '高二', '高三'].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
            <label>
              考区
              <select name="province_code" defaultValue={user.province_code} className="field w-full">
                <ProvinceOptions provinces={provinces} />
              </select>
            </label>
            <label>
              班级简介
              <textarea className="field w-full" name="description" maxLength={500} />
            </label>
            <ErrorNotice error={error} />
            <button disabled={busy} className="btn primary">
              创建并生成邀请码
            </button>
          </form>
        </Modal>
      )}

      {assigning && room && (
        <Modal title={`向「${room.name}」布置互动实验`} onClose={() => !busy && setAssigning(false)}>
          <form className="stack" onSubmit={submitAssignment}>
            <label className="grid gap-1.5 text-sm">
              从作品精选广场选择已校验实验卡片
              <select
                className="field w-full"
                required
                value={assignSlug || galleryCards.data?.[0]?.slug || ''}
                onChange={(e) => setAssignSlug(e.target.value)}
              >
                {(galleryCards.data ?? []).map((g) => (
                  <option key={g.slug} value={g.slug}>
                    [{subjectName[g.subject] || g.subject}] {plainMathLabel(g.title)}
                    {g.teacher_verified ? ' · 教研认证' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm">
              课堂 / 课后探究要求
              <textarea
                className="field w-full"
                rows={3}
                maxLength={800}
                value={assignNote}
                onChange={(e) => setAssignNote(e.target.value)}
                placeholder="例如：请拖动参数验证临界条件，并在讲堂中通过 1 道迁移题点亮星图。"
              />
            </label>
            <div className="row justify-end">
              <button type="button" className="btn ghost" disabled={busy} onClick={() => setAssigning(false)}>
                取消
              </button>
              <button className="btn primary" disabled={busy || !galleryCards.data?.length}>
                <Send size={14} />
                {busy ? '派发中…' : '派发给全班'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {!creating && <ErrorNotice error={error} />}
      <ErrorNotice error={list.error} retry={list.reload} />
      {list.loading && !list.data && <Loading />}
      {list.data?.length === 0 && (
        <Empty
          title={teacher ? '创建你的第一个班级' : '还没有加入班级'}
          description={teacher ? '创建班级后可一键查看学生 × 知识点误区热力矩阵。' : '向任课老师获取 6 位邀请码后在上方输入，即可加入班级。'}
        />
      )}

      {!!list.data?.length && (
        <div className="class-layout">
          <aside className="stack !gap-3">
            {list.data.map((c) => (
              <button
                key={c.id}
                aria-pressed={selected?.id === c.id}
                className="class-choice card text-left"
                onClick={() => {
                  setSelectedCell(null)
                  select(c.id)
                }}
              >
                <strong>
                  <MathText text={c.name} />
                </strong>
                <span className="row muted mt-2 text-xs">
                  <Users size={15} />
                  {c.member_count} 人 · 平均得分率 {pct(c.avg_accuracy_pct)}
                </span>
              </button>
            ))}
          </aside>

          <div className="stack min-w-0">
            <ErrorNotice error={detail.error} retry={detail.reload} />
            {detail.loading && !room && <Loading />}
            {room && (
              <>
                {/* Classroom Header + KPI Summary */}
                <section className="card stack">
                  <div className="row justify-between flex-wrap gap-2">
                    <h2 className="section-title">
                      <MathText text={room.name} />
                    </h2>
                    <div className="row">
                      {teacher && (
                        <button
                          className="btn"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(room.invite_code)
                              notify('邀请码已复制')
                            } catch {
                              notify('请手动复制 ' + room.invite_code, 'error')
                            }
                          }}
                        >
                          <Copy />
                          邀请码 <b className="tracking-widest text-brand">{room.invite_code}</b>
                        </button>
                      )}
                      {teacher && (
                        <button
                          className="btn primary"
                          onClick={() => {
                            setAssignNote('请完成交互参数探究并点击「复刻进讲堂」完成课堂推演与迁移检验。')
                            setAssigning(true)
                          }}
                        >
                          <Plus size={15} />
                          布置互动实验
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="muted">
                    {room.teacher_name} · {room.grade} · {subjects[room.subject] || '数理化综合'} ·{' '}
                    {room.member_count} 人 · 平均得分率 {pct(room.avg_accuracy_pct)}
                  </p>
                  {room.description && <MathText text={sanitizeClassCopy(room.description)} />}

                  {mapData && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--line)]">
                      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                        <div className="text-[11px] muted">在班学生</div>
                        <div className="text-lg font-semibold tabular-nums mt-0.5">{mapData.summary.student_count} 人</div>
                      </div>
                      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                        <div className="text-[11px] muted">追踪知识点</div>
                        <div className="text-lg font-semibold tabular-nums mt-0.5">{mapData.summary.concept_count} 项</div>
                      </div>
                      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                        <div className="text-[11px] muted">高危共性误区</div>
                        <div
                          className="text-lg font-semibold tabular-nums mt-0.5"
                          style={{ color: mapData.summary.high_risk_concepts > 0 ? '#C96A42' : 'var(--ink)' }}
                        >
                          {mapData.summary.high_risk_concepts} 项
                        </div>
                      </div>
                      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                        <div className="text-[11px] muted">迁移校验掌握率</div>
                        <div className="text-lg font-semibold tabular-nums mt-0.5 text-[#2D6A5B]">
                          {mapData.summary.avg_mastery_pct}%
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* Multi-Tenant Cohort Misconception Heatmap Matrix */}
                <section className="card space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="section-title inline-flex items-center gap-2">
                        <Grid2x2 size={17} className="text-[#C96A42]" />
                        班级共性误区热力矩阵（学生 × 知识点）
                      </h2>
                      <p className="muted text-xs mt-1">
                        综合全班待巩固错题、个人星图节点及课堂推演与迁移记录生成；点击任意格子查看详细诊断。
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#C96A42]/45 bg-[#C96A42]/15 text-[#B54E28]">
                        存在误区
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#D49A3A]/45 bg-[#D49A3A]/15 text-[#9A6B16]">
                        探究中
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#2D6A5B]/45 bg-[#2D6A5B]/15 text-[#2D6A5B]">
                        迁移已掌握
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--line)] bg-[var(--surface-2)] muted">
                        未涉足
                      </span>
                    </div>
                  </div>

                  {heatmap.error && <ErrorNotice error={heatmap.error} retry={heatmap.reload} />}
                  {heatmap.loading && !mapData && <Loading />}

                  {mapData && mapData.concepts.length === 0 && (
                    <p className="muted text-sm">
                      班级暂无错题或星图学习实证。学生在讲堂完成迁移检验或提交测验后，热力矩阵会自动点亮。
                    </p>
                  )}

                  {mapData && mapData.concepts.length > 0 && (
                    <>
                      {/* High-risk Misconception Callout Bar */}
                      {mapData.concepts.some((c) => c.severity === 'high') && (
                        <div className="rounded-xl border border-[#C96A42]/35 bg-[#C96A42]/8 p-3.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-start gap-2 text-xs leading-5">
                            <AlertTriangle size={15} className="text-[#C96A42] shrink-0 mt-0.5" />
                            <div>
                              <strong className="text-[#B54E28]">共性误区预警：</strong>
                              {mapData.concepts
                                .filter((c) => c.severity === 'high')
                                .slice(0, 3)
                                .map((c) => `「${c.label}」(${c.misconception_students}人卡点)`)
                                .join('、')}
                            </div>
                          </div>
                          {teacher ? (
                            <button
                              type="button"
                              className="btn text-xs !py-1 !border-[#C96A42]/40 !text-[#B54E28]"
                              onClick={() => setAssigning(true)}
                            >
                              <FlaskConical size={13} />
                              定向派发互动实验
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn text-xs !py-1"
                              onClick={() => navigate('/learn')}
                            >
                              <Sparkles size={13} />
                              去讲堂攻克卡点
                            </button>
                          )}
                        </div>
                      )}

                      <div className="relative overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                        <table className="w-max min-w-full border-collapse text-xs">
                          <thead>
                            <tr className="bg-[var(--surface-2)] border-b border-[var(--line)]">
                              <th className="text-left px-3.5 py-2.5 font-semibold text-[var(--ink)] sticky left-0 z-10 bg-[var(--surface-2)] border-r border-[var(--line)] shadow-[2px_0_6px_-3px_rgba(27,26,23,0.12)] min-w-[118px] whitespace-nowrap">
                                学生 \ 知识点
                              </th>
                              {mapData.concepts.map((c) => (
                                <th
                                  key={c.key}
                                  className="px-3 py-2.5 font-medium text-center min-w-[132px] align-bottom last:pr-5"
                                  title={`${c.label} · 误区人数 ${c.misconception_students} / 掌握 ${c.mastered_students}`}
                                >
                                  <div className="line-clamp-2 text-[var(--ink)] leading-snug">
                                    <MathText text={c.label} />
                                  </div>
                                  <div className="mt-1.5 flex items-center justify-center gap-1.5 text-[10px] whitespace-nowrap">
                                    <span className="muted shrink-0">{subjectName[c.subject] || c.subject}</span>
                                    <span
                                      className="px-1.5 py-0.5 rounded-full tabular-nums font-medium shrink-0"
                                      style={{
                                        background:
                                          c.severity === 'high'
                                            ? 'rgba(201,106,66,0.16)'
                                            : c.severity === 'medium'
                                              ? 'rgba(212,154,58,0.16)'
                                              : 'rgba(45,106,91,0.12)',
                                        color:
                                          c.severity === 'high'
                                            ? '#B54E28'
                                            : c.severity === 'medium'
                                              ? '#9A6B16'
                                              : '#2D6A5B',
                                      }}
                                    >
                                      风险 {c.risk_score}%
                                    </span>
                                  </div>
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {mapData.matrix.map((row) => (
                              <tr key={row.student_id} className="border-t border-[var(--line)]">
                                <td className="px-3.5 py-2.5 font-medium text-[var(--ink)] sticky left-0 z-10 bg-[var(--surface)] border-r border-[var(--line)] shadow-[2px_0_6px_-3px_rgba(27,26,23,0.12)] min-w-[118px] whitespace-nowrap">
                                  <div>{row.display_name}</div>
                                  {row.grade && <div className="text-[10px] muted">{row.grade}</div>}
                                </td>
                                {row.cells.map((cell) => {
                                  const tone = cellTone(cell.state)
                                  return (
                                    <td key={cell.concept_key} className="p-1.5 text-center last:pr-4">
                                      <button
                                        type="button"
                                        title={`${row.display_name} · ${plainMathLabel(cell.concept_key)}：${plainMathLabel(cell.state_label)}`}
                                        onClick={() =>
                                          setSelectedCell({
                                            student: row.display_name,
                                            concept: cell.concept_key,
                                            label: cell.state_label,
                                          })
                                        }
                                        className="w-full py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-transform hover:scale-[1.03] cursor-pointer"
                                        style={{
                                          background: tone.bg,
                                          borderColor: tone.border,
                                          color: tone.color,
                                        }}
                                      >
                                        {tone.text}
                                      </button>
                                    </td>
                                  )
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {selectedCell && (
                        <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2 text-xs flex items-center justify-between gap-2">
                          <span>
                            <strong>{selectedCell.student}</strong> ·{' '}
                            <span><MathText text={selectedCell.concept} /></span>：
                            <span className="font-medium text-[var(--ink)]">
                              <MathText text={sanitizeClassCopy(selectedCell.label)} />
                            </span>
                          </span>
                          <button type="button" className="link text-xs" onClick={() => setSelectedCell(null)}>
                            收起
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </section>

                {/* Interactive Artifact Assignments */}
                <section className="card space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <h2 className="section-title inline-flex items-center gap-2">
                        <FlaskConical size={17} className="text-[#2D6A5B]" />
                        班级互动实验作业
                      </h2>
                      <p className="muted text-xs mt-0.5">
                        学生点击「复刻进讲堂」即可自动计入班级实操进度，并衔接书房分步精讲。
                      </p>
                    </div>
                    <button type="button" className="btn text-xs" onClick={() => navigate('/gallery')}>
                      浏览作品精选广场
                    </button>
                  </div>

                  {!mapData?.assignments.length ? (
                    <p className="muted text-sm">
                      {teacher
                        ? '尚未向本班布置互动实验，点击右上角「布置互动实验」或前往作品精选广场派发。'
                        : '老师暂未布置互动实验任务，你可以先去「作品精选广场」自由体验。'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {mapData.assignments.map((a) => {
                        const pctDone =
                          a.total_students > 0
                            ? Math.min(100, Math.round((a.forked_students / a.total_students) * 100))
                            : 0
                        return (
                          <div
                            key={a.id}
                            className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-4 flex flex-col justify-between gap-3"
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="row gap-1.5">
                                  <span className="badge">{subjectName[a.subject] || a.subject}</span>
                                  {a.teacher_verified && (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-[#2D6A5B] font-medium">
                                      <CheckCircle2 size={12} />
                                      教研认证
                                    </span>
                                  )}
                                </div>
                                {teacher && (
                                  <button
                                    type="button"
                                    className="icon-btn !w-7 !h-7 text-[var(--rose)]"
                                    title="撤回该实验任务"
                                    disabled={busy}
                                    onClick={() => void removeAssignment(a.id)}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                              <strong className="block text-sm text-[var(--ink)]">
                                <MathText text={a.title} />
                              </strong>
                              {a.instructions && (
                                <p className="muted text-xs leading-5">
                                  <MathText text={sanitizeClassCopy(a.instructions)} />
                                </p>
                              )}
                            </div>

                            <div className="space-y-2 pt-2 border-t border-[var(--line)]">
                              <div className="flex items-center justify-between text-[11px] muted tabular-nums">
                                <span>班级复刻实操进度</span>
                                <span>
                                  {a.forked_students} / {a.total_students} 人（{pctDone}%）
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-[var(--line)] overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{ width: `${pctDone}%`, background: '#2D6A5B' }}
                                />
                              </div>
                              <div className="flex gap-2 pt-1">
                                <button
                                  type="button"
                                  className="btn flex-1 justify-center text-xs !py-1.5"
                                  onClick={() => navigate(`/share/${a.share_slug}`)}
                                >
                                  <ExternalLink size={12} />
                                  打开实验
                                </button>
                                <button
                                  type="button"
                                  className="btn primary flex-1 justify-center text-xs !py-1.5"
                                  disabled={!!forkingSlug}
                                  onClick={() => void forkAssignment(a)}
                                >
                                  <Sparkles size={12} />
                                  {forkingSlug === a.share_slug ? '复刻中…' : '复刻进讲堂'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>

                {/* Legacy Weak Points Bar + Roster */}
                <section className="card">
                  <h2 className="section-title mb-4">班级高频错题排行</h2>
                  {room.class_weak_points.map((w, i) => (
                    <div className="weak-line" key={w.knowledge_point}>
                      <span>
                        {i + 1}　<MathText text={w.knowledge_point} />
                      </span>
                      <progress
                        value={w.student_wrong_count}
                        max={room.class_weak_points[0].student_wrong_count}
                      />
                      <span>{w.student_wrong_count} 题</span>
                    </div>
                  ))}
                  {!room.class_weak_points.length && <p className="muted">目前没有待巩固错题。</p>}
                </section>

                <section className="card">
                  <h2 className="section-title mb-4">{teacher ? '学生花名册' : '同学学习概览'}</h2>
                  {room.members.map((m) => (
                    <div key={m.student_id} className="row border-t border-line py-3">
                      <strong className="mr-auto break-all">
                        <MathText text={m.display_name} />
                      </strong>
                      <span className="muted text-sm">
                        测验 {m.submission_count} 次　平均 {pct(m.avg_accuracy_pct)}　待巩固{' '}
                        {m.unmastered_wrongs} 题
                      </span>
                      {teacher && (
                        <button disabled={busy} className="link" onClick={() => remove(m)}>
                          移出
                        </button>
                      )}
                    </div>
                  ))}
                  {!room.members.length && <p className="muted">学生加入后会显示在这里。</p>}
                </section>

                <button className="btn self-end !text-[var(--rose)]" disabled={busy} onClick={() => remove()}>
                  {teacher ? '解散班级' : '退出班级'}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
