import { useState, type ReactNode } from 'react'
import { Download, Trash2 } from 'lucide-react'
import { download, errorMessage } from '../api'
import { ErrorNotice, Modal, useWorkspace } from '../ui'
import './teacher.css'

export const subjects: Record<string, string> = { math: '数学', physics: '物理', chemistry: '化学' }
export const levels = ['基础', '中档', '压轴']
export function localDate(value: string, time = false) {
  const date = new Date(/Z$|[+-]\d\d:\d\d$/.test(value) ? value : value + 'Z')
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="teacher-field">
      <span>{label}</span>
      {children}
    </label>
  )
}

export function Subjects({
  value,
  change,
  all = false,
}: {
  value: string
  change: (s: string) => void
  all?: boolean
}) {
  return (
    <select aria-label="学科" className="field" value={value} onChange={(e) => change(e.target.value)}>
      {all && <option value="">全部学科</option>}
      {Object.entries(subjects).map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  )
}
export function Provinces({
  value,
  change,
  all = false,
}: {
  value: string
  change: (s: string) => void
  all?: boolean
}) {
  const { provinces } = useWorkspace()
  return (
    <select aria-label="考区" className="field" value={value} onChange={(e) => change(e.target.value)}>
      <option value="ALL">{all ? '全部考区' : '全国通用'}</option>
      {provinces
        .filter((p) => p.code !== 'ALL')
        .map((p) => (
          <option key={p.code} value={p.code}>
            {p.name}
          </option>
        ))}
    </select>
  )
}
export function Difficulty({ value, change }: { value: number; change: (n: number) => void }) {
  return (
    <select className="field" value={value} onChange={(e) => change(+e.target.value)}>
      {levels.map((name, i) => (
        <option value={i + 1} key={name}>
          {name} · {i + 1} 级
        </option>
      ))}
    </select>
  )
}
export function Status({ status }: { status: string }) {
  return status === 'published' ? (
    <span className="badge teal">已发布</span>
  ) : (
    <span className="badge">草稿</span>
  )
}

export function useAction() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return { run, busy, error, setError }
}

export function ConfirmDelete({
  title,
  children,
  cancel,
  remove,
}: {
  title: string
  children: ReactNode
  cancel: () => void
  remove: () => Promise<void>
}) {
  const { busy, error, run } = useAction()
  return (
    <Modal title={title} onClose={() => !busy && cancel()}>
      <div className="stack">
        <div className="leading-7 break-words">{children}</div>
        {error && <ErrorNotice error={error} />}
        <div className="row justify-end">
          <button className="btn" disabled={busy} onClick={cancel}>
            取消
          </button>
          <button className="btn danger" disabled={busy} onClick={() => run(remove)}>
            <Trash2 size={16} />
            {busy ? '删除中…' : '确认删除'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function ExportScores({ quizId }: { quizId?: number }) {
  const { busy, error, run } = useAction()
  return (
    <div className="grid gap-2 justify-items-start">
      <button
        className="btn"
        disabled={busy}
        onClick={() =>
          run(() =>
            download(
              '/api/reports/class-csv',
              quizId ? '班级成绩-' + quizId + '.csv' : '班级成绩.csv',
              quizId ? { quiz_id: quizId } : undefined,
            ),
          )
        }
      >
        <Download size={16} />
        {busy ? '正在导出…' : quizId ? '导出本卷成绩 CSV' : '导出班级成绩 CSV'}
      </button>
      {error && <ErrorNotice error={error} />}
    </div>
  )
}
