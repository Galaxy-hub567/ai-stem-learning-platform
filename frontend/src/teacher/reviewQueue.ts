type ReviewItem = { q_type: string; teacher_override_score: number | null }

/** Wrap at the end of this submission, never proposing the answer being saved. */
export function nextUnreviewedShort(answers: readonly ReviewItem[], current: number): number {
  if (current < 0 || current >= answers.length) return -1
  for (let offset = 1; offset < answers.length; offset++) {
    const index = (current + offset) % answers.length
    const a = answers[index]
    if (a.q_type === 'short' && a.teacher_override_score == null) return index
  }
  return -1
}
