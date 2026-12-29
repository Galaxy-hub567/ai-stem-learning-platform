// A submission can have a provisional score while some answers are still ungraded.
type Mark = { is_correct: boolean | null; score: number; max_score: number }
export function gradeState(status: string, answers?: Mark[]) {
  if (status === 'grading_failed') return 'failed'
  if (status === 'graded' && !answers?.some(a => a.is_correct == null)) return 'graded'
  return 'pending'
}

export function gradeLabel(status: string) {
  return { failed: '批改失败，待复核', pending: '待批改', graded: '已批阅' }[gradeState(status)]
}

// is_correct is a mastery threshold (60% for short answers), not a full mark.
export function markState(answer: Mark) {
  if (answer.is_correct == null) return 'unmarked'
  if (answer.score >= answer.max_score && answer.is_correct) return 'full'
  return answer.score > 0 ? 'partial' : 'wrong'
}

export function isPerfect(status: string, answers: Mark[], total: number, max: number) {
  return gradeState(status, answers) === 'graded' && answers.length > 0 && max > 0 &&
    total === max && answers.every(a => markState(a) === 'full')
}

// Earlier versions stored a queue message in the same field as the teacher's notes.
export function feedbackText(text: string) {
  return text.replace(/^等待后台 AI[^\n]*(?:\n|$)/, '').trim()
}
