export interface SubmissionCounts {
  total_submissions: number
  graded_submissions: number
  pending_submissions: number
  failed_submissions: number
  unscored_submissions: number
}

export interface AssessmentStats extends SubmissionCounts {
  graded_questions: number
  question_fallback_count: number
  quiz_fallback_count: number
}

export function submissionSummary(s: SubmissionCounts) {
  const extra = s.unscored_submissions ? ` · 未计分 ${s.unscored_submissions} 份` : ''
  return `已交 ${s.total_submissions} 份 · 已出分 ${s.graded_submissions} 份 · 待批 ${s.pending_submissions} 份 · 批改失败 ${s.failed_submissions} 份` + extra
}

export function snapshotNote(s: AssessmentStats) {
  const notes = []
  if (s.question_fallback_count) notes.push(`${s.question_fallback_count} 道旧题的考点取自当前题目`)
  if (s.quiz_fallback_count) notes.push(`${s.quiz_fallback_count} 份旧答卷的学科与章节取自当前试卷`)
  return notes.length ? '部分历史记录缺少快照，' + notes.join('，') + '。' : ''
}

export function averageLabel(rate: number | null) {
  return rate == null ? '暂无已出分答卷' : `平均得分率 ${rate}%`
}
