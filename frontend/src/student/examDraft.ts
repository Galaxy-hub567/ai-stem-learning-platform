import type { QuestionStudentOut as Question, QuizDetailOut, QuizSubmitRequest } from '../types'

export type StudentQuiz = Omit<QuizDetailOut, 'questions'> & { questions: Question[] }
type ExamSubmission = QuizSubmitRequest & { attempt_id: string; quiz_version: string }
export type ExamMode = 'exam' | 'remediation'
export type ExamDraft = {
  quizId: number
  mode: ExamMode
  version: string
  title: string
  questions: Question[]
  attemptId: string
  answers: Record<number, string>
  flagged: number[]
  index: number
  started: number
  minutes: number
  conflict?: string
  // Only the request the student confirmed may be replayed after a lost response.
  pending?: QuizSubmitRequest['answers']
}

export function examOwner(server: string, user: string) {
  return 'orrery.exam.v2:' + JSON.stringify([server, user]) + ':'
}

export function draftKey(owner: string, draft: ExamDraft) {
  return owner + JSON.stringify([draft.quizId, draft.mode, draft.version])
}

export function newDraft(quiz: StudentQuiz, mode: ExamMode): ExamDraft {
  return {
    quizId: quiz.id, mode, version: quiz.quiz_version, title: quiz.title,
    // Keep only the student-facing fields, even if the API adds other fields later.
    questions: quiz.questions.map(({ id, quiz_id, stem, q_type, options, knowledge_point, difficulty, max_score }) =>
      ({ id, quiz_id, stem, q_type, options, knowledge_point, difficulty, max_score })),
    attemptId: crypto.getRandomValues(new Uint32Array(4)).join('-'),
    answers: {}, flagged: [], index: 0, started: Date.now(), minutes: 0,
  }
}

function validDraft(d: ExamDraft): boolean {
  return Number.isInteger(d?.quizId) && (d.mode === 'exam' || d.mode === 'remediation') &&
    typeof d.version === 'string' && !!d.version.trim() && typeof d.title === 'string' &&
    typeof d.attemptId === 'string' && !!d.attemptId && Number.isFinite(d.started) && Number.isFinite(new Date(d.started).getTime()) &&
    Number.isInteger(d.minutes) && Array.isArray(d.flagged) && d.flagged.every(Number.isInteger) &&
    d.answers && typeof d.answers === 'object' && Object.values(d.answers).every(a => typeof a === 'string') &&
    Array.isArray(d.questions) && d.questions.length > 0 && d.questions.every(q =>
      Number.isInteger(q.id) && q.quiz_id === d.quizId && typeof q.stem === 'string' &&
      Array.isArray(q.options) && q.options.every(o => typeof o === 'string')) &&
    Number.isInteger(d.index) && d.index >= 0 && d.index < d.questions.length &&
    (d.conflict === undefined || typeof d.conflict === 'string') &&
    (d.pending === undefined || (Array.isArray(d.pending) && d.pending.length === d.questions.length &&
      d.pending.every((a, i) => a.question_id === d.questions[i].id && typeof a.student_answer === 'string')))
}

// Discover versions independently of the latest GET, including when a withdrawn quiz returns 403.
export function readDrafts(owner: string): ExamDraft[] {
  const drafts: ExamDraft[] = []
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (!key?.startsWith(owner)) continue
      try {
        const draft: ExamDraft = JSON.parse(sessionStorage.getItem(key) || 'null')
        if (validDraft(draft) && key === draftKey(owner, draft)) drafts.push(draft)
      } catch { /* A damaged record must not hide other versions. */ }
    }
  } catch { /* Session storage is optional in privacy mode. */ }
  return drafts.sort((a, b) => b.started - a.started)
}

export function saveDraft(owner: string, draft: ExamDraft) {
  try {
    const key = draftKey(owner, draft)
    if (draft.conflict || draft.pending || draft.flagged.length || draft.index || draft.minutes ||
        Object.values(draft.answers).some(Boolean)) {
      sessionStorage.setItem(key, JSON.stringify(draft))
    } else {
      sessionStorage.removeItem(key)
    }
    return true
  } catch {
    return false
  }
}

export function examSubmission(draft: ExamDraft, replay = false): ExamSubmission {
  if (draft.conflict || (replay && !draft.pending)) throw new Error('无法提交这份草稿。')
  return {
    attempt_id: draft.attemptId,
    quiz_version: draft.version,
    mode: draft.mode,
    answers: replay ? draft.pending! : draft.questions.map(item => ({
      question_id: item.id,
      student_answer: draft.answers[item.id]?.trim() || '',
    })),
  }
}

export function questionChanges(before: Question[], after: Question[]) {
  const old = new Map(before.map((q, i) => [q.id, { q, i }]))
  const changes: string[] = []
  after.forEach((q, i) => {
    const prev = old.get(q.id)
    if (!prev) {
      changes.push(`新增第 ${i + 1} 题`)
      return
    }
    old.delete(q.id)
    const fields = (['stem', 'q_type', 'options', 'max_score', 'difficulty', 'knowledge_point'] as const)
      .filter(k => JSON.stringify(prev.q[k]) !== JSON.stringify(q[k]))
    const labels = { stem: '题干', q_type: '题型', options: '选项', max_score: '分值', difficulty: '难度', knowledge_point: '考点' }
    const moved = prev.i === i ? '' : `（原第 ${prev.i + 1} 题）`
    if (fields.length) changes.push(`第 ${i + 1} 题${moved}的${fields.map(k => labels[k]).join('、')}已修改`)
    else if (moved) changes.push(`原第 ${prev.i + 1} 题现为第 ${i + 1} 题`)
  })
  for (const { i } of old.values()) changes.push(`已删除原第 ${i + 1} 题`)
  return changes
}
