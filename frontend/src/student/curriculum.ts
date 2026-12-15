import { api } from '../api'
import type { QuizSummaryOut } from '../types'

export interface CurriculumChapterOverview {
  id: number
  subject: string
  book_name: string
  grade_hint: string
  chapter_no: number
  title: string
  key_points: string[]
  gaokao_weight: string
  exam_tips: string
  quiz_count: number
  quizzes: Array<{ id: number; title: string; province_code: string }>
  question_count: number
  handbook_resource_id: number | null
  resource_count: number
  answered_count: number
  mastery_pct: number | null
}

export interface CurriculumOverview {
  countdown: {
    grade: string
    target_year: number
    target_date: string
    days_left: number
  }
  province_code: string
  province_name: string
  total_chapters: number
  total_published_quizzes: number
  total_pool_questions: number
  total_resources: number
  daily_plan: Array<{
    step: number
    title: string
    subtitle: string
    duration_min: number
    action_label: string
    target_path: string
  }>
  chapters: CurriculumChapterOverview[]
}

export async function getOverview() {
  const [{ data }, quizzes] = await Promise.all([
    api.get<CurriculumOverview>('/api/curriculum/overview'),
    // Preserve the overview's associations if the optional exact match lookup fails.
    api.get<QuizSummaryOut[]>('/api/quizzes').catch(() => ({ data: [] as QuizSummaryOut[] })),
  ])
  for (const ch of data.chapters) {
    const exact = quizzes.data.find((q) => q.chapter_id === ch.id && q.status === 'published')
    if (exact) ch.quizzes = [exact, ...ch.quizzes.filter((q) => q.id !== exact.id)]
  }
  // The overview can recommend a different province when no local paper exists.
  for (const item of data.daily_plan) {
    const quiz = quizzes.data.find((q) => item.target_path === '/exams/take/' + q.id)
    if (quiz && quiz.province_code !== data.province_code) {
      item.title = '演练推荐专题卷'
      item.action_label = '开始专题测验'
    }
  }
  return data
}
