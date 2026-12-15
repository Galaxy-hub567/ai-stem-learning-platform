import { lazy, Suspense } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { getOverview } from '../student/curriculum'
import { subjects } from '../student/Practice'
import { ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'
import { Feed } from './Feed'
import './labs.css'
const labs = {
  math: lazy(() => import('./MathLab')),
  physics: lazy(() => import('./PhysicsLab')),
  chemistry: lazy(() => import('./ChemistryLab')),
}
export default function SubjectHall() {
  const { subject = '' } = useParams()
  const { user } = useWorkspace()
  const overview = useLoad(getOverview, [user.province_code, user.grade])
  if (!Object.hasOwn(labs, subject)) return <Navigate replace to="/subjects/math" />
  const Lab = labs[subject as keyof typeof labs]
  const chapters = overview.data?.chapters.filter((c) => c.subject === subject)
  const teacher = user.role === 'teacher'
  return (
    <div className="stack">
      <header className="row justify-between">
        <h1>{subjects[subject]}馆</h1>
        <div className="row">
          {Object.keys(subjects)
            .filter((k) => k !== subject)
            .map((s) => (
              <Link key={s} to={'/subjects/' + s} className="link">
                {subjects[s]}馆
              </Link>
            ))}
          <Link className="btn" to={'/textbooks?subject=' + subject}>
            AI 课本精讲
          </Link>
        </div>
      </header>
      <Suspense fallback={<Loading />}>
        <Lab />
      </Suspense>
      <Feed key={subject} subject={subject} />
      <section className="card">
        <h2 className="section-title mb-3">课标进度 · {chapters?.length ?? '…'} 章</h2>
        <ErrorNotice error={overview.error} retry={overview.reload} />
        {chapters?.map((c) => (
          <div key={c.id} className="row py-3 border-t border-line">
            <div className="mr-auto">
              <strong>
                {c.chapter_no}　<MathText text={c.title} />
              </strong>
              <p className="muted text-xs mt-1">
                {c.book_name} · {c.gaokao_weight}
              </p>
            </div>
            {!teacher && (
              <>
                <progress max={100} value={c.mastery_pct ?? 0} />
                <span className="muted">{c.mastery_pct == null ? '未练习' : c.mastery_pct + '%'}</span>
              </>
            )}
            {c.handbook_resource_id && (
              <Link
                className="link"
                to={(teacher ? '/teacher/resources?preview=' : '/notes?handbook=') + c.handbook_resource_id}
              >
                精读
              </Link>
            )}
            {c.quizzes[0] && (
              <Link
                className="btn"
                to={(teacher ? '/teacher/studio?quiz=' : '/exams/take/') + c.quizzes[0].id}
              >
                {teacher ? '查看试卷' : '章节练习'}
              </Link>
            )}
          </div>
        ))}
      </section>
    </div>
  )
}
