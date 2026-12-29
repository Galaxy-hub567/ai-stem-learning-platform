import { gradeLabel } from '../grading'
import { useMemo, useState, type ReactNode } from 'react'
import { Download, Trash2 } from 'lucide-react'
import { api, download, errorMessage } from '../api'
import {
  ConfirmDialog,
  SearchCombobox,
  SelectField,
  TactileButton,
  type SearchComboboxOption,
  type SelectFieldOption,
  type SelectFieldSize,
  type TactileButtonSize,
} from '../design'
import { ErrorNotice, useWorkspace } from '../ui'
import type { ProvinceOut } from '../types'
import './teacher.css'
import './folio.css'

export const subjects: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
}

export const levels = ['基础', '中档', '压轴'] as const

export const gradeOptions = ['高一至高三', '高一', '高二', '高三'] as const

const KNOWN_REGIONS = ['新课标 I 卷', '新课标 II 卷', '自主命题'] as const

export function localDate(value: string, time = false) {
  if (!value) return '—'
  const date = new Date(/Z$|[+-]\d\d:\d\d$/.test(value) ? value : value + 'Z')
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

export function compactDate(value: string, time = false) {
  if (!value) return '—'
  const date = new Date(/Z$|[+-]\d\d:\d\d$/.test(value) ? value : value + 'Z')
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

export function buildProvinceOptions(
  provinces: ProvinceOut[],
  {
    allValue = 'ALL',
    allLabel = '全国通用',
    includeAll = true,
  }: {
    allValue?: string
    allLabel?: string
    includeAll?: boolean
  } = {},
): SearchComboboxOption[] {
  const options: SearchComboboxOption[] = []
  if (includeAll) {
    options.push({
      value: allValue,
      label: allLabel,
      hint: '不限特定省份考区',
      keywords: ['all', 'quanguo', '全国', '全部', '通用'],
    })
  }
  const nonAll = provinces.filter((p) => p.code !== 'ALL')
  const matched = new Set<string>()
  for (const region of KNOWN_REGIONS) {
    const items = nonAll.filter((p) => p.exam_region === region)
    for (const p of items) {
      matched.add(p.code)
      options.push({
        value: p.code,
        label: p.name,
        group: region,
        hint: p.exam_mode || undefined,
        keywords: [p.code, p.exam_region ?? '', p.exam_mode ?? '', p.textbook_version ?? ''],
      })
    }
  }
  const others = nonAll.filter((p) => !matched.has(p.code))
  for (const p of others) {
    options.push({
      value: p.code,
      label: p.name,
      group: '其他考区',
      hint: p.exam_mode || undefined,
      keywords: [p.code, p.exam_region ?? '', p.exam_mode ?? '', p.textbook_version ?? ''],
    })
  }
  return options
}

export function Field({
  label,
  hint,
  as = 'label',
  children,
}: {
  label: string
  hint?: ReactNode
  as?: 'label' | 'div'
  children: ReactNode
}) {
  if (as === 'div') {
    return (
      <div className="teacher-field">
        <div className="teacher-field__head">
          <span className="teacher-field__label">{label}</span>
          {hint && <span className="teacher-field__hint">{hint}</span>}
        </div>
        {children}
      </div>
    )
  }
  return (
    <label className="teacher-field">
      <span className="teacher-field__head">
        <span className="teacher-field__label">{label}</span>
        {hint && <span className="teacher-field__hint">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export interface SelectorCommonProps {
  name?: string
  id?: string
  disabled?: boolean
  size?: SelectFieldSize
  className?: string
  ariaLabel?: string
}

export interface SubjectSelectProps extends SelectorCommonProps {
  value: string
  change?: (s: string) => void
  onChange?: (s: string) => void
  all?: boolean
  allLabel?: string
}

export function Subjects({
  value,
  change,
  onChange,
  all = false,
  allLabel = '全部学科',
  name,
  id,
  disabled,
  size = 'md',
  className,
  ariaLabel = '学科',
}: SubjectSelectProps) {
  const options = useMemo<SelectFieldOption[]>(() => {
    const list: SelectFieldOption[] = []
    if (all) list.push({ value: '', label: allLabel })
    for (const [key, label] of Object.entries(subjects)) {
      list.push({ value: key, label })
    }
    return list
  }, [all, allLabel])

  return (
    <SelectField
      id={id}
      name={name}
      value={value}
      onChange={(next) => {
        onChange?.(next)
        change?.(next)
      }}
      options={options}
      disabled={disabled}
      size={size}
      ariaLabel={ariaLabel}
      placeholder={all ? allLabel : '选择学科'}
      className={className}
    />
  )
}

export const SubjectSelect = Subjects

export interface ProvinceSelectProps extends SelectorCommonProps {
  value: string
  change?: (s: string) => void
  onChange?: (s: string) => void
  all?: boolean
  allValue?: string
  allLabel?: string
  includeAll?: boolean
}

export function Provinces({
  value,
  change,
  onChange,
  all = false,
  allValue = 'ALL',
  allLabel,
  includeAll = true,
  name,
  id,
  disabled,
  size = 'md',
  className,
  ariaLabel = '考区',
}: ProvinceSelectProps) {
  const { provinces } = useWorkspace()
  const resolvedAllLabel = allLabel ?? (all ? '全部考区' : '全国通用')

  const options = useMemo(
    () =>
      buildProvinceOptions(provinces, {
        allValue,
        allLabel: resolvedAllLabel,
        includeAll,
      }),
    [provinces, allValue, resolvedAllLabel, includeAll],
  )

  return (
    <SearchCombobox
      id={id}
      name={name}
      value={value}
      onChange={(next) => {
        onChange?.(next)
        change?.(next)
      }}
      options={options}
      disabled={disabled}
      size={size}
      ariaLabel={ariaLabel}
      placeholder={resolvedAllLabel}
      searchPlaceholder="搜索省份、卷型或代码…"
      emptyText="未找到匹配考区"
      className={className}
    />
  )
}

export const ProvinceSelect = Provinces

export interface GradeSelectProps extends SelectorCommonProps {
  value: string
  change?: (g: string) => void
  onChange?: (g: string) => void
  includeAllRange?: boolean
}

export function GradeSelect({
  value,
  change,
  onChange,
  includeAllRange = true,
  name,
  id,
  disabled,
  size = 'md',
  className,
  ariaLabel = '适用年级',
}: GradeSelectProps) {
  const options = useMemo<SelectFieldOption[]>(() => {
    const source = includeAllRange ? gradeOptions : gradeOptions.slice(1)
    return source.map((g) => ({ value: g, label: g }))
  }, [includeAllRange])

  return (
    <SelectField
      id={id}
      name={name}
      value={value}
      onChange={(next) => {
        onChange?.(next)
        change?.(next)
      }}
      options={options}
      disabled={disabled}
      size={size}
      ariaLabel={ariaLabel}
      placeholder="选择适用年级"
      className={className}
    />
  )
}

export interface DifficultySelectProps extends SelectorCommonProps {
  value: number
  change?: (n: number) => void
  onChange?: (n: number) => void
}

const difficultyHints = ['基础概念与常规应用', '高考中档综合梯度', '压轴思维与综合突破'] as const

export function Difficulty({
  value,
  change,
  onChange,
  name,
  id,
  disabled,
  size = 'md',
  className,
  ariaLabel = '难度',
}: DifficultySelectProps) {
  const options = useMemo<SelectFieldOption[]>(
    () =>
      levels.map((label, i) => ({
        value: String(i + 1),
        label: `${label} · ${i + 1} 级`,
        hint: difficultyHints[i],
      })),
    [],
  )

  return (
    <SelectField
      id={id}
      name={name}
      value={String(value)}
      onChange={(next) => {
        const parsed = Number(next)
        if (!Number.isNaN(parsed)) {
          onChange?.(parsed)
          change?.(parsed)
        }
      }}
      options={options}
      disabled={disabled}
      size={size}
      ariaLabel={ariaLabel}
      placeholder="选择难度"
      className={className}
    />
  )
}

export function Status({ status }: { status: string }) {
  if (status === 'published') {
    return (
      <span className="tw-status tw-status--published">
        <span className="tw-status__dot" aria-hidden="true" />
        已发布
      </span>
    )
  }
  if (status === 'pending_short_grading' || status === 'grading_failed') {
    return (
      <span className="tw-status tw-status--pending">
        <span className="tw-status__dot" aria-hidden="true" />
        {gradeLabel(status)}
      </span>
    )
  }
  if (status === 'graded') {
    return (
      <span className="tw-status tw-status--published">
        <span className="tw-status__dot" aria-hidden="true" />
        已批阅
      </span>
    )
  }
  return (
    <span className="tw-status tw-status--draft">
      <span className="tw-status__dot" aria-hidden="true" />
      {status === 'draft' ? '草稿' : '状态待确认'}
    </span>
  )
}

export function SubjectTag({ subject }: { subject: string }) {
  const tone =
    subject === 'math'
      ? 'math'
      : subject === 'physics'
        ? 'physics'
        : subject === 'chemistry'
          ? 'chemistry'
          : 'neutral'
  return <span className={`tw-subject-tag tw-subject-tag--${tone}`}>{subjects[subject] ?? subject}</span>
}

export function SectionHeader({
  marker,
  title,
  subtitle,
  actions,
  className,
}: {
  marker?: string
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={['tw-section-head', className].filter(Boolean).join(' ')}>
      <div className="tw-section-head__copy">
        <div className="tw-section-head__title-row">
          {marker && <span className="orrery-section-num">{marker}</span>}
          <h2 className="tw-section-head__title">{title}</h2>
        </div>
        {subtitle && <p className="tw-section-head__sub">{subtitle}</p>}
      </div>
      {actions && <div className="tw-section-head__actions">{actions}</div>}
    </div>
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
  const { busy, error, setError } = useAction()
  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) {
          setError('')
          cancel()
        }
      }}
      title={title}
      description={
        <div className="space-y-2.5">
          <div>{children}</div>
          {error && <ErrorNotice error={error} />}
        </div>
      }
      tone="danger"
      confirmLabel={busy ? '删除中…' : '确认删除'}
      cancelLabel="取消"
      loading={busy}
      icon={<Trash2 size={17} strokeWidth={1.9} />}
      onConfirm={async () => {
        setError('')
        try {
          await remove()
        } catch (e) {
          setError(errorMessage(e))
          throw e
        }
      }}
    />
  )
}

export function ExportScores({
  quizId,
  size = 'sm',
  label,
}: {
  quizId?: number
  size?: TactileButtonSize
  label?: string
}) {
  const { notify } = useWorkspace()
  const { busy, run } = useAction()
  const buttonLabel = label ?? (quizId ? '导出本卷 CSV' : '导出班级成绩')

  return (
    <TactileButton
      variant="outline"
      size={size}
      loading={busy}
      iconLeft={<Download size={14} strokeWidth={1.85} />}
      onClick={() =>
        void run(async () => {
          try {
            await download(
              '/api/reports/class-csv',
              quizId ? `班级成绩-${quizId}.csv` : '班级成绩.csv',
              quizId ? { quiz_id: quizId } : undefined,
            )
          } catch (e) {
            notify(errorMessage(e), 'error')
            throw e
          }
        })
      }
    >
      {busy ? '正在导出…' : buttonLabel}
    </TactileButton>
  )
}

// Re-export api helper for teacher module convenience if needed
export { api }
