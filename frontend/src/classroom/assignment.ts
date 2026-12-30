import type { HeatmapAssignment, StudentAssignment } from './types'

export function assignmentSource(a: Pick<HeatmapAssignment, 'id' | 'classroom_id' | 'created_at'>) {
  return { assignment_id: a.id, classroom_id: a.classroom_id, assignment_created_at: a.created_at }
}

// Route state keeps class identifiers off public URLs and copied share links.
export function previewState(a: HeatmapAssignment) {
  return { assignment: { slug: a.share_slug, ...assignmentSource(a) } }
}

export function previewSource(state: ReturnType<typeof previewState> | null, slug: string) {
  const task = state?.assignment
  if (!task || task.slug !== slug) return undefined
  return {
    assignment_id: task.assignment_id,
    classroom_id: task.classroom_id,
    assignment_created_at: task.assignment_created_at,
  }
}

export function assignmentLabel(a: StudentAssignment) {
  const progress = a.my_progress
  if (!progress) return a.ever_forked ? '曾复刻此实验 · 本次未打开' : '本次未打开'
  const labels = ['本次已打开']
  if (progress.observed) labels.push('已提交观察')
  else if (progress.interacted && !progress.transfer_passed) labels.push('已作答')
  if (progress.transfer_passed) labels.push('迁移已通过')
  return labels.join(' · ')
}
