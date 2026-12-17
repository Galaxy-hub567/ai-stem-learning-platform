import { useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, X, CircleCheck, CircleX } from 'lucide-react'
import { SelectField, type SelectFieldOption, type SelectFieldSize } from '../design'
import { MathText, plainMathLabel } from '../ui'
import { stripOptionPrefix } from '../option'
import type { QuestionTeacherOut } from '../types'
import './practice.css'

export type Question = Pick<
  QuestionTeacherOut,
  'id' | 'quiz_id' | 'stem' | 'options' | 'knowledge_point' | 'difficulty' | 'q_type' | 'max_score'
>
export const subjects: Record<string, string> = { math: '数学', physics: '物理', chemistry: '化学' }
export const levels = ['', '基础', '中档', '压轴']

const ALL_SUBJECT_VALUE = '__all__'

export function useInitialSubject() {
  const [params] = useSearchParams()
  const value = params.get('subject') || ''
  return Object.hasOwn(subjects, value) ? value : ''
}

export function SubjectFilter({
  value,
  onChange,
  all = true,
  disabled,
  size = 'md',
  className,
}: {
  value: string
  onChange: (value: string) => void
  all?: boolean
  disabled?: boolean
  size?: SelectFieldSize
  className?: string
}) {
  const options = useMemo<SelectFieldOption[]>(
    () => [
      ...(all ? [{ value: ALL_SUBJECT_VALUE, label: '全部学科' }] : []),
      ...Object.entries(subjects).map(([id, name]) => ({ value: id, label: name })),
    ],
    [all],
  )
  const resolvedValue = value === '' && all ? ALL_SUBJECT_VALUE : value
  return (
    <SelectField
      value={resolvedValue}
      onChange={(next) => onChange(next === ALL_SUBJECT_VALUE ? '' : next)}
      options={options}
      ariaLabel="学科"
      disabled={disabled}
      size={size}
      className={['practice-filter', className].filter(Boolean).join(' ')}
    />
  )
}

export function dateLabel(iso: string) {
  const date = new Date(/(Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : iso + 'Z')
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function normalizeChoiceLetter(raw?: string): string {
  if (!raw) return ''
  const trimmed = raw.trim().toUpperCase()
  const match = /^[（(]?([A-Z])[）).．、:：]?$/.exec(trimmed)
  return match ? match[1] : trimmed
}

function isShortOption(raw: string, letter: string): boolean {
  const stripped = stripOptionPrefix(raw, letter).trim()
  if (!stripped) return true
  if (/\$\$|\\\[|\n|\\begin\{|\\dfrac|\\sum|\\int|\\lim/.test(stripped)) return false
  return plainMathLabel(stripped).length <= 18
}

export function ChoiceList({
  options,
  value,
  correct,
  onChange,
  disabled,
}: {
  options: string[]
  value?: string
  correct?: string
  onChange?: (letter: string) => void
  disabled?: boolean
}) {
  const normalizedValue = normalizeChoiceLetter(value)
  const normalizedCorrect = normalizeChoiceLetter(correct)
  const useTwoCol =
    options.length >= 2 &&
    options.every((option, i) => isShortOption(option, String.fromCharCode(65 + i)))

  return (
    <div className={'practice-choices' + (useTwoCol ? ' practice-choices--grid' : '')}>
      {options.map((option, i) => {
        const letter = String.fromCharCode(65 + i)
        const picked = normalizedValue === letter
        const right = !!normalizedCorrect && normalizedCorrect === letter
        const state = right ? 'right' : picked ? (normalizedCorrect ? 'wrong' : 'picked') : ''
        const body = (
          <>
            <span className="choice-letter">{letter}</span>
            <MathText className="min-w-0 flex-1" text={stripOptionPrefix(option, letter)} />
            {right && <Check size={17} className="shrink-0" aria-label="正确选项" />}
            {picked && normalizedCorrect && !right && (
              <X size={17} className="shrink-0" aria-label="已选错误选项" />
            )}
          </>
        )
        return onChange && !normalizedCorrect ? (
          <button
            type="button"
            className={'practice-choice ' + state}
            key={letter}
            disabled={disabled}
            aria-pressed={picked}
            onClick={() => onChange(letter)}
          >
            {body}
          </button>
        ) : (
          <div className={'practice-choice compact ' + state} key={letter}>
            {body}
          </div>
        )
      })}
    </div>
  )
}

const symbols = [
  ['分数', '\\frac{}{}', '\\frac{a}{b}'],
  ['根号', '\\sqrt{}', '\\sqrt{x}'],
  ['变化量', '\\Delta', '\\Delta'],
  ['小于等于', '\\le', '\\le'],
  ['大于等于', '\\ge', '\\ge'],
  ['无穷大', '\\infty', '\\infty'],
  ['平方', '^2', 'x^2'],
  ['下标', '_{}', 'x_{a}'],
]

export function ShortAnswer({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  disabled?: boolean
}) {
  const editor = useRef<HTMLTextAreaElement>(null)
  function insert(code: string) {
    if (disabled) return
    const field = editor.current
    if (!field) return
    const start = field.selectionStart,
      end = field.selectionEnd
    const before = value.slice(0, start),
      after = value.slice(end)
    const selected = value.slice(start, end)
    const unescaped = before.replace(/\\\$/g, '')
    const inline = (unescaped.match(/\$/g)?.length || 0) % 2 === 1
    const block = (unescaped.match(/\$\$/g)?.length || 0) % 2 === 1
    const inBrackets =
      before.lastIndexOf('\\(') > before.lastIndexOf('\\)') ||
      before.lastIndexOf('\\[') > before.lastIndexOf('\\]')
    const delimiter = inline || block || inBrackets ? '' : '$'
    const token = code.includes('{}') ? code.replace('{}', () => '{' + selected + '}') : selected + code
    const blank = token.indexOf('{}')
    const cursor = start + delimiter.length + (blank < 0 ? token.length : blank + 1)
    onChange(before + delimiter + token + delimiter + after)
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(cursor, cursor)
    })
  }
  return (
    <div className="practice-editor">
      <div className="flex flex-wrap gap-1 border-b p-2" role="group" aria-label="插入数学符号">
        {symbols.map(([name, code, display]) => (
          <button
            key={name}
            type="button"
            title={name}
            aria-label={name}
            disabled={disabled}
            onClick={() => insert(code)}
          >
            <MathText text={'$' + display + '$'} />
          </button>
        ))}
      </div>
      <textarea
        ref={editor}
        rows={6}
        aria-label="简答题答案"
        disabled={disabled}
        value={value}
        placeholder="写下思路与解题步骤，可使用上方工具插入公式。"
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="border-t bg-stone-50 p-4">
        <div className="muted mb-2 text-caption">实时预览</div>
        {value.trim() ? (
          <MathText text={value} className="stem" />
        ) : (
          <span className="muted">公式与解题过程将在这里显示</span>
        )}
      </div>
    </div>
  )
}

export function Verdict({ correct }: { correct: boolean | null }) {
  if (correct == null) return <span className="badge">待批改</span>
  return correct ? (
    <span className="badge teal">
      <CircleCheck size={14} /> 回答正确
    </span>
  ) : (
    <span className="badge rose">
      <CircleX size={14} /> 需巩固
    </span>
  )
}

export function Explanation({
  answer,
  explanation,
  response,
}: {
  answer: string
  explanation: string
  response?: string
}) {
  return (
    <div className="practice-explanation">
      {response !== undefined && (
        <div>
          <strong>我的答案</strong>
          <MathText text={response || '未作答'} />
        </div>
      )}
      <div>
        <strong>参考答案</strong>
        <MathText className="text-[var(--teal)]" text={answer} />
      </div>
      {explanation && (
        <div>
          <strong>解题分析</strong>
          <MathText text={explanation} />
        </div>
      )}
    </div>
  )
}
