import { useState } from 'react'
import { Copy, Users, RefreshCw } from 'lucide-react'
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
const pct = (n?: number | null) => (n == null ? '暂无成绩' : n + '%')
const path = '/api/classrooms'
export default function Classes() {
  const { user, provinces, notify } = useWorkspace()
  const teacher = user.role === 'teacher'
  const [id, select] = useState<number>()
  const [creating, open] = useState(false)
  const [code, enter] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const list = useLoad(async () => (await api.get<ClassroomOut[]>(path)).data, [])
  const selected = list.data?.find((c) => c.id === id) ?? list.data?.[0]
  const detail = useLoad(
    async () => (selected ? (await api.get<Detail>(path + '/' + selected.id)).data : undefined),
    [selected?.id],
  )
  const room = detail.data
  function reload() {
    list.reload()
    detail.reload()
  }
  async function save(body: ClassroomCreateRequest | { invite_code: string }) {
    wait(true)
    fail('')
    try {
      const { data } = await api.post<ClassroomOut>(path + (teacher ? '' : '/join'), body)
      select(data.id)
      list.reload()
      detail.reload()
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
      if (student) detail.reload()
      else select(undefined)
      notify(action + '成功')
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="stack">
      <PageTitle
        title={teacher ? '班级管理' : '我的班级'}
        description={
          teacher
            ? '分享邀请码，让学生加入班级并汇总学习进度。'
            : '向老师索取 6 位邀请码，示范班可使用 ZX2026。'
        }
      >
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
      </PageTitle>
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
      {!creating && <ErrorNotice error={error} />}
      <ErrorNotice error={list.error} retry={list.reload} />
      {list.loading && !list.data && <Loading />}
      {list.data?.length === 0 && <Empty title={teacher ? '创建你的第一个班级' : '还没有加入班级'} />}
      {!!list.data?.length && (
        <div className="class-layout">
          <aside className="stack !gap-3">
            {list.data.map((c) => (
              <button
                key={c.id}
                aria-pressed={selected?.id === c.id}
                className="class-choice card text-left"
                onClick={() => select(c.id)}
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
          <div className="stack">
            <ErrorNotice error={detail.error} retry={detail.reload} />
            {detail.loading && !room && <Loading />}
            {room && (
              <>
                <section className="card stack">
                  <div className="row justify-between">
                    <h2 className="section-title">
                      <MathText text={room.name} />
                    </h2>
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
                  </div>
                  <p className="muted">
                    {room.teacher_name} · {room.grade} · {subjects[room.subject] || '数理化综合'} ·{' '}
                    {room.member_count} 人 · 平均得分率 {pct(room.avg_accuracy_pct)}
                  </p>
                  {room.description && <MathText text={room.description} />}
                </section>
                <section className="card">
                  <h2 className="section-title mb-4">班级高频薄弱点</h2>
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
