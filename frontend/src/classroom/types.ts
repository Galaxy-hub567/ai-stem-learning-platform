import type { ProvinceOut, ClassroomOut } from '../types'
import { plainMathLabel } from '../ui'
import type { SearchComboboxOption, SelectFieldOption } from '../design'

export const CLASSROOM_API = '/api/classrooms'

export interface ClassroomMemberRow {
  student_id: string
  username?: string
  display_name: string
  province_code?: string
  grade?: string
  submission_count: number
  avg_accuracy_pct: number | null
  unmastered_wrongs: number
  joined_at?: string
}

export interface ClassroomDetail extends ClassroomOut {
  members: ClassroomMemberRow[]
  class_weak_points: { knowledge_point: string; subject?: string; student_wrong_count: number }[]
}

export interface HeatmapConcept {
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

export interface HeatmapCell {
  concept_key: string
  state: 0 | 1 | 2 | 3
  state_label: string
  wrongs: number
  transfer_verified: boolean
}

export interface HeatmapAssignment {
  id: number
  classroom_id: number
  share_slug: string
  share_url: string
  title: string
  subject: string
  artifact_kind: string
  teacher_verified: boolean
  instructions: string
  total_students: number
  created_at: string
}

export interface TeacherAssignment extends HeatmapAssignment {
  ever_forked_students: number
  forked_students: number
  interacted_students: number
  observed_students: number
  transfer_passed_students: number
}

export interface StudentAssignment extends HeatmapAssignment {
  ever_forked: boolean
  my_progress: {
    session_id: number
    interacted: boolean
    observed: boolean
    transfer_passed: boolean
  } | null
}

export interface HeatmapPayload<T extends HeatmapAssignment = TeacherAssignment> {
  classroom_id: number
  classroom_name: string
  concepts: HeatmapConcept[]
  matrix: {
    student_id: string
    display_name: string
    grade: string
    cells: HeatmapCell[]
  }[]
  assignments: T[]
  summary: {
    student_count: number
    concept_count: number
    high_risk_concepts: number
    avg_mastery_pct: number
  }
}

export interface GalleryOption {
  slug: string
  title: string
  subject: string
  teacher_verified: boolean
}

export interface StudentSessionSummary {
  id: number
  title: string
  subject: string
  mode: string
  phase: string
  extracted_at?: string | null
  created_at: string
  updated_at: string
}

export interface StudentSubmissionSummary {
  submission_id: number
  quiz_id: number
  quiz_title: string
  subject: string
  province_code: string
  mode: string
  total_score: number
  max_score: number
  accuracy_pct: number
  status: string
  submitted_at: string
}

export const subjectName: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
  all: '综合',
}

export const subjectFolioLabel: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
  all: '数理化',
}

export const SUBJECT_SELECT_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: 'all', label: '数理化综合', hint: '覆盖数学、物理与化学' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

export const GRADE_SELECT_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '高一', label: '高一' },
  { value: '高二', label: '高二' },
  { value: '高三', label: '高三' },
]

const KNOWN_REGIONS = ['新课标 I 卷', '新课标 II 卷', '自主命题'] as const

export function buildProvinceComboboxOptions(
  provinces: ProvinceOut[],
): SearchComboboxOption[] {
  const options: SearchComboboxOption[] = [
    {
      value: 'ALL',
      label: '全部考区',
      hint: '全国通用',
      keywords: ['all', '全国', '全部', '通用'],
    },
  ]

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
        hint: p.exam_mode || p.code,
        keywords: [p.code, region, p.exam_mode ?? ''],
      })
    }
  }

  for (const p of nonAll) {
    if (matched.has(p.code)) continue
    options.push({
      value: p.code,
      label: p.name,
      group: '其他考区',
      hint: p.exam_mode || p.code,
      keywords: [p.code, p.exam_region ?? '', p.exam_mode ?? ''],
    })
  }

  return options
}

export function pct(n?: number | null): string {
  return n == null ? '暂无成绩' : `${n}%`
}

export function sanitizeClassCopy(raw: string): string {
  return (raw ?? '')
    .replace(/内置示范班级（邀请码\s*[A-Z0-9]+）[，,]?\s*/g, '班级学习空间：')
    .replace(/内置示范班级/g, '教学班级')
    .replace(/POE-T\s*迁移证据/gi, '课堂推演与迁移记录')
    .replace(/POE-T\s*迁移检验/gi, '课堂推演与迁移检验')
    .replace(/POE-T\s*深度讲解/gi, '分步精讲')
    .replace(/POE-T\s*探究/gi, '书房推演')
    .replace(/\bPOE-T\b/gi, '课堂推演')
}

export function buildLearnFocusUrl(topic: string, subject?: string): string {
  const cleanTopic = topic.trim()
  const validSubject =
    subject === 'math' || subject === 'physics' || subject === 'chemistry'
      ? subject
      : ''
  return (
    '/learn?q=' +
    encodeURIComponent(
      '请针对我的薄弱点「' + cleanTopic + '」做一次分步精讲并出一道典型变式题',
    ) +
    (validSubject ? '&subject=' + validSubject : '')
  )
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return ''
  const normalized = /(Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : `${iso}Z`
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
  })
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return ''
  const normalized = /(Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : `${iso}Z`
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export interface CellToneStyle {
  bg: string
  border: string
  color: string
  text: string
  badgeLabel: string
}

/**
 * Style C warm pigment palette for Teacher Heatmap cells.
 * Uses semantic CSS tokens so both Archival Cotton Paper and Night Lamp themes
 * maintain crisp contrast and zero color collapse.
 */
export function heatmapCellTone(state: 0 | 1 | 2 | 3): CellToneStyle {
  if (state === 1) {
    return {
      bg: 'var(--vermilion-soft)',
      border: 'color-mix(in srgb, var(--vermilion) 44%, transparent)',
      color: 'var(--vermilion)',
      text: '误区',
      badgeLabel: '存在误区',
    }
  }
  if (state === 2) {
    return {
      bg: 'var(--brass-soft)',
      border: 'color-mix(in srgb, var(--brass) 45%, transparent)',
      color: 'color-mix(in srgb, var(--brass) 84%, var(--ink))',
      text: '探究中',
      badgeLabel: '探究中',
    }
  }
  if (state === 3) {
    return {
      bg: 'var(--emerald-soft)',
      border: 'color-mix(in srgb, var(--emerald) 42%, transparent)',
      color: 'var(--emerald)',
      text: '已掌握',
      badgeLabel: '迁移已掌握',
    }
  }
  return {
    bg: 'var(--surface-2)',
    border: 'var(--line)',
    color: 'var(--muted)',
    text: '—',
    badgeLabel: '未涉足',
  }
}

export function subjectBadgeTone(subject?: string): {
  bg: string
  color: string
  border: string
} {
  if (subject === 'math') {
    return {
      bg: 'var(--indigo-soft)',
      color: 'var(--indigo)',
      border: 'color-mix(in srgb, var(--indigo) 26%, transparent)',
    }
  }
  if (subject === 'physics') {
    return {
      bg: 'var(--emerald-soft)',
      color: 'var(--emerald)',
      border: 'color-mix(in srgb, var(--emerald) 26%, transparent)',
    }
  }
  if (subject === 'chemistry') {
    return {
      bg: 'var(--brass-soft)',
      color: 'color-mix(in srgb, var(--brass) 84%, var(--ink))',
      border: 'color-mix(in srgb, var(--brass) 30%, transparent)',
    }
  }
  return {
    bg: 'var(--surface-2)',
    color: 'var(--ink-2)',
    border: 'var(--line)',
  }
}

export function buildGalleryComboboxOptions(
  items: GalleryOption[],
): SearchComboboxOption[] {
  return items.map((g) => {
    const subj = subjectName[g.subject] || g.subject
    const cleanTitle = plainMathLabel(g.title)
    return {
      value: g.slug,
      label: cleanTitle,
      group: subj,
      hint: g.teacher_verified ? `${subj} · 教研认证` : subj,
      keywords: [g.slug, subj, g.subject, g.teacher_verified ? '教研认证' : ''],
    }
  })
}
