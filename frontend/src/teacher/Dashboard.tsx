import { ArrowUpRight, CheckCheck, FileCheck2, FileSpreadsheet, Files, Globe2, Map, NotebookPen, Plus } from 'lucide-react'
import { api } from '../api'
import { BarChart } from '../Charts'
import { DashboardSkeleton, Empty, ErrorNotice, MathText, PageTitle, useLoad, useWorkspace } from '../ui'
import { ExportScores, Status, subjects } from './shared'

type TeacherStats = {
  total_quizzes: number
  published_quizzes: number
  pending_short_review_count: number
  high_error_knowledge_points: { knowledge_point: string; error_rate: number; wrong: number; total: number }[]
  quiz_summaries: {
    quiz_id: number
    title: string
    subject: string
    province_code: string
    status: string
    submission_count: number
    avg_accuracy_pct: number
  }[]
}

export default function Dashboard() {
  const { navigate, provinces } = useWorkspace()
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<TeacherStats>('/api/stats/teacher')).data,
    [],
  )
  const stats = [
    {
      label: '总试卷数',
      value: data?.total_quizzes,
      icon: Files,
      color: 'var(--blue)',
      to: '/teacher/studio',
    },
    {
      label: '已发布试卷',
      value: data?.published_quizzes,
      icon: CheckCheck,
      color: 'var(--teal)',
      to: '/teacher/studio?status=published',
    },
    {
      label: '待复核简答题',
      value: data?.pending_short_review_count,
      icon: NotebookPen,
      color: '#A06518',
      to: '/teacher/review',
    },
  ]
  const errors = data?.high_error_knowledge_points ?? []
  return (
    <div className="stack">
      <PageTitle title="教研总览" description="覆盖全国 31 省市考情与高中数理化 30 章课标，掌握班级学情并快速备课建卷。">
        <ExportScores />
        <button className="btn" onClick={() => navigate('/teacher/studio?create=bulk')}>
          <FileSpreadsheet size={16} />
          批量导入试卷
        </button>
        <button className="btn primary" onClick={() => navigate('/teacher/studio?create=ai')}>
          <Plus size={17} />
          AI 新建试卷
        </button>
      </PageTitle>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <button
          type="button"
          className="card flex items-center justify-between gap-3 !p-4 text-left hover:border-brand/50"
          onClick={() => navigate('/teacher/provinces')}
        >
          <span className="flex items-center gap-2.5 text-sm font-medium">
            <Map size={17} className="text-brand" />
            全国 31 省市考情对比库
          </span>
          <ArrowUpRight size={15} className="muted" />
        </button>
        <button
          type="button"
          className="card flex items-center justify-between gap-3 !p-4 text-left hover:border-brand/50"
          onClick={() => navigate('/teacher/resources')}
        >
          <span className="flex items-center gap-2.5 text-sm font-medium">
            <Globe2 size={17} className="text-mastery" />
            网页抓取 / AI 讲义 / 权威收录
          </span>
          <ArrowUpRight size={15} className="muted" />
        </button>
        <button
          type="button"
          className="card flex items-center justify-between gap-3 !p-4 text-left hover:border-brand/50"
          onClick={() => navigate('/teacher/review')}
        >
          <span className="flex items-center gap-2.5 text-sm font-medium">
            <FileCheck2 size={17} className="text-brand" />
            学生答卷与简答题人工复核
          </span>
          <ArrowUpRight size={15} className="muted" />
        </button>
      </div>
      {loading && !data ? (
        <DashboardSkeleton teacher />
      ) : error ? (
        <ErrorNotice error={error} retry={reload} />
      ) : (
        data && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {stats.map(({ label, value, icon: Icon, color, to }) => (
                <button
                  key={label}
                  className="card group text-left flex items-center justify-between gap-3 sm:block"
                  onClick={() => navigate(to)}
                >
                  <span className="flex items-center gap-2">
                    <Icon size={18} style={{ color }} />
                    {label}
                    <ArrowUpRight
                      className="ml-auto hidden sm:block opacity-40 group-hover:opacity-100"
                      size={16}
                    />
                  </span>
                  <span className="block sm:mt-4 font-semibold text-3xl tabular-nums leading-tight">
                    {value}
                  </span>
                </button>
              ))}
            </div>
            <section className="card">
              <div className="row justify-between">
                <h2 className="section-title">高频错题知识点</h2>
                <span className="muted text-sm">按错误率从高到低排列</span>
              </div>
              {errors.length ? (
                <BarChart
                  labels={errors.map((e) => e.knowledge_point)}
                  values={errors.map((e) => e.error_rate)}
                />
              ) : (
                <Empty title="暂无知识点统计" description="学生提交答卷后，这里会显示各知识点的错误率。" />
              )}
            </section>
            <section className="card min-w-0">
              <div className="row justify-between">
                <h2 className="section-title">试卷作答情况</h2>
                <button className="teacher-action" onClick={() => navigate('/teacher/studio')}>
                  管理试卷
                  <ArrowUpRight size={15} />
                </button>
              </div>
              {!data.quiz_summaries.length ? (
                <Empty title="还没有试卷" description="在试卷工坊创建并发布第一份试卷。" />
              ) : (
                <div className="overflow-x-auto mt-2">
                  <table className="teacher-table">
                    <thead>
                      <tr>
                        <th>试卷</th>
                        <th>状态</th>
                        <th>提交次数</th>
                        <th>平均得分率</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.quiz_summaries.map((q) => (
                        <tr key={q.quiz_id}>
                          <td className="w-[40%]">
                            <MathText text={q.title} className="font-medium" />
                            <div className="muted text-xs mt-1">
                              {subjects[q.subject]} ·{' '}
                              {provinces.find((p) => p.code === q.province_code)?.name ?? q.province_code}
                            </div>
                          </td>
                          <td>
                            <Status status={q.status} />
                          </td>
                          <td>
                            <span className="sm:hidden muted">提交 </span>
                            {q.submission_count}
                            <span className="sm:hidden"> 次</span>
                          </td>
                          <td>
                            <span className="sm:hidden muted">平均得分率 </span>
                            {q.submission_count ? q.avg_accuracy_pct + '%' : '—'}
                          </td>
                          <td>
                            {q.status === 'published' ? (
                              <button
                                className="teacher-action"
                                onClick={() => navigate('/teacher/review?quiz=' + q.quiz_id)}
                              >
                                查看答卷
                              </button>
                            ) : (
                              <button
                                className="teacher-action"
                                onClick={() => navigate('/teacher/studio?quiz=' + q.quiz_id)}
                              >
                                编辑草稿
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )
      )}
    </div>
  )
}
