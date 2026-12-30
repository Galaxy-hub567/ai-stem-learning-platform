import type { LearnSubject } from './learnDraft'

export const TOPIC_LIMIT = 2000

export function ocrRequest(question: { question_md: string; subject: LearnSubject }, skipProbe: boolean) {
  // A split question is independent even if the launcher came from a plan or a pinned item.
  return {
    topic: question.question_md.trim(),
    subject: question.subject,
    mode: 'teach',
    skip_probe: skipProbe,
    defer_run: true,
    use_personal_vault: false,
  } as const
}

export function reviewIds(params: URLSearchParams) {
  const readId = (key: string) => {
    const values = params.getAll(key)
    const id = Number(values[0])
    if (values.length !== 1 || !/^[1-9]\d*$/.test(values[0]) || !Number.isSafeInteger(id)) {
      throw new Error('复盘链接不完整，请从答卷重新选择题目。')
    }
    return id
  }
  return { submission: readId('review_submission'), answer: readId('review_answer') }
}

interface Question {
  q_type: string
  stem: string
  options: string[]
  knowledge_point: string
  explanation: string
}

interface ReviewAnswer extends Question {
  answer_id: number
  student_answer: string
  correct_answer: string
  is_correct: boolean | null
  score: number
  max_score: number
}

export interface ReviewSubmission {
  submission_id: number
  student_id: string
  subject: string
  answers: ReviewAnswer[]
}

function questionLines(question: Question) {
  const { stem, options, q_type, knowledge_point } = question
  if (typeof stem !== 'string' || !stem.trim() || !Array.isArray(options) ||
    (q_type === 'mcq' && options.length < 2) ||
    !options.every(o => typeof o === 'string' && o.trim())) {
    throw new Error('题干或选项不完整，请返回原题核对。')
  }
  return [
    knowledge_point && `考点：${knowledge_point}`,
    `题干：${stem}`,
    ...options.map((option, i) => {
      const letter = String.fromCharCode(65 + i)
      const label = /^\s*[（(]?([A-Z])[.．、)）:：]/.exec(option)
      return label?.[1] === letter ? option : `${letter}. ${option}`
    }),
  ]
}

export function submissionTopic(data: ReviewSubmission, ids: ReturnType<typeof reviewIds>, userId: string) {
  if (data?.submission_id !== ids.submission || data.student_id !== userId || !Array.isArray(data.answers)) {
    throw new Error('无法核对这份答卷，请返回答卷重新打开。')
  }
  const matches = data.answers.filter(a => a.answer_id === ids.answer)
  const item = matches[0]
  if (matches.length !== 1 || typeof item.student_answer !== 'string') {
    throw new Error('答卷中找不到对应的作答，请返回答卷重新选题。')
  }
  return [
    '请结合我的作答复盘这道题，讲清关键步骤和容易出错的地方。',
    ...questionLines(item),
    `我的作答：${item.student_answer || '未作答'}`,
    item.is_correct == null ? '本题尚未评分' : `得分：${item.score}/${item.max_score}`,
    item.correct_answer && `参考答案：${item.correct_answer}`,
    item.explanation && `原题解析：${item.explanation}`,
  ].filter(Boolean).join('\n')
}

export function wrongBookTopic(item: Question & { answer: string; original_answer?: string | null }, redo: string) {
  return [
    '请带我复盘这道错题，找出容易出错的地方，再一步步推导。',
    ...questionLines(item),
    item.original_answer != null && `上次错答：${item.original_answer || '未作答'}`,
    redo.trim() && `我这次重做的答案：${redo}`,
    item.answer && `参考答案：${item.answer}`,
    item.explanation && `题目解析：${item.explanation}`,
  ].filter(Boolean).join('\n')
}
