import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpenText, ExternalLink, RefreshCw, Sparkles } from 'lucide-react'
import { ResourcePreview } from '../ResourcePreview'
import { api } from '../api'
import { ErrorNotice, MathText, Loading, useLoad, useWorkspace } from '../ui'
import { subjects } from '../student/Practice'
import type { ResourceSummaryOut } from '../types'
type Platform = { id: string; title: string; resource_type: string; source_url: string }
// Directory results also contain searches. Pin one actual lesson for each lab.
const lessons: Record<string, [string, string]> = {
  math: ['导数公式、切线与单调性极值', 'BV1JFzCBSEdG'],
  physics: ['必修一力学与牛顿运动定律', 'BV1vF2TBbEmp'],
  chemistry: ['平衡移动与勒夏特列原理', 'BV1XP411H77P'],
}
interface FeedData {
  province_name: string
  weak_knowledge_points: string[]
  handbooks: (ResourceSummaryOut & { push_reason: string })[]
  open_platforms: Platform[]
  recommended_quizzes: { id: number; title: string }[]
  textbooks: { id: number; title: string; chapter_count: number }[]
}
export function Feed({ subject, compact = false }: { subject: string; compact?: boolean }) {
  const { user } = useWorkspace()
  const [id, preview] = useState<number>()
  const [all, expand] = useState(false)
  const { data, loading, error, reload } = useLoad(async () => {
    const [{ data }, videos] = await Promise.all([
      api.get<FeedData>('/api/resources/feed', { params: { subject, province_code: user.province_code } }),
      api
        .get<Platform[]>('/api/resources/open-directory', {
          params: { subject, category: '名师专题视频' },
          timeout: 5000,
        })
        .catch(() => null),
    ])
    const platforms = new Map([...data.open_platforms, ...(videos?.data || [])].map((v) => [v.source_url, v]))
    for (const item of data.handbooks) {
      if (
        item.source_url &&
        ['blog', 'video'].includes(item.resource_type) &&
        !platforms.has(item.source_url)
      )
        platforms.set(item.source_url, {
          id: 'resource-' + item.id,
          title: item.title,
          source_url: item.source_url,
          resource_type: item.resource_type,
        })
    }
    return {
      ...data,
      handbooks: data.handbooks.filter((h) => !['blog', 'video'].includes(h.resource_type)),
      platforms: [...platforms.values()].sort(
        (a, b) => Number(b.resource_type === 'video') - Number(a.resource_type === 'video'),
      ),
    }
  }, [subject, user.province_code])
  const limit = all ? Infinity : compact ? 2 : 3
  const base = user.role === 'teacher' ? '/teacher/studio?quiz=' : '/exams/take/'
  return (
    <>
      <section className="card recommendations">
        <div className="row justify-between">
          <h2 className="row section-title">
            <Sparkles className="text-brand" size={18} />
            {subjects[subject]}学习推荐
          </h2>
          <div className="row">
            <small className="muted">{data?.province_name}</small>
            <button className="link" onClick={reload} disabled={loading}>
              <RefreshCw size={15} />
              刷新
            </button>
          </div>
        </div>
        <ErrorNotice error={error} retry={reload} />
        {loading && !data && <Loading />}
        {data && (
          <>
            {!!data.weak_knowledge_points.length && (
              <div className="row mt-3">
                优先巩固
                {data.weak_knowledge_points.map((k) => (
                  <MathText key={k} className="badge amber" text={k} />
                ))}
              </div>
            )}
            <div className="feed-grid">
              <div>
                <h3>讲义精读</h3>
                {data.handbooks.slice(0, limit).map((h) => (
                  <button key={h.id} onClick={() => preview(h.id)}>
                    <small>{h.push_reason}</small>
                    <MathText text={h.title} />
                  </button>
                ))}
              </div>
              <div>
                <h3>名师视频与公开资源</h3>
                <a
                  target="_blank"
                  rel="noopener noreferrer"
                  href={'https://www.bilibili.com/video/' + lessons[subject][1] + '/'}
                >
                  <span className="text-brand">视频直达 · {lessons[subject][0]}</span>
                  <ExternalLink size={14} />
                </a>
                {data.platforms
                  .filter((p) => /^https?:\/\//.test(p.source_url))
                  .slice(0, limit - 1)
                  .map((p) => (
                    <a key={p.id} target="_blank" rel="noopener noreferrer" href={p.source_url}>
                      <MathText text={p.title} />
                      <ExternalLink size={14} />
                    </a>
                  ))}
              </div>
              <div>
                <h3>专题测验</h3>
                {data.recommended_quizzes.slice(0, limit).map((q) => (
                  <Link key={q.id} to={base + q.id}>
                    <MathText text={q.title} />
                  </Link>
                ))}
              </div>
            </div>
            <button className="link mt-3" onClick={() => expand(!all)}>
              {all ? '收起推荐' : '查看全部推荐'}
            </button>
          </>
        )}
        {id && <ResourcePreview id={id} onClose={() => preview(undefined)} />}
      </section>
      {!compact && (
        <section className="card row justify-between">
          <div className="min-w-0">
            <h2 className="section-title row">
              <BookOpenText size={20} />
              AI 课本精讲
            </h2>
            {data?.textbooks.map((b) => (
              <Link
                className="block mt-2 text-brand"
                key={b.id}
                to={'/textbooks?subject=' + subject + '&book=' + b.id}
              >
                <MathText text={b.title} /> · {b.chapter_count} 章
              </Link>
            ))}
          </div>
          <Link className="btn primary" to={'/textbooks?subject=' + subject}>
            书架与整书导入
          </Link>
        </section>
      )}
    </>
  )
}
export function Halls() {
  return (
    <div className="hall-links">
      {Object.entries(subjects).map(([key, name], i) => (
        <Link key={key} to={'/subjects/' + key} className={key}>
          <div>
            <strong>{name}馆</strong>
            <span>{['函数、切线与圆锥曲线', '运动、碰撞与磁场', '分子构型与化学平衡'][i]}</span>
          </div>
          <svg viewBox="0 0 120 96" aria-hidden="true" stroke="currentColor" fill="none" strokeWidth="2">
            {i === 0 ? (
              <>
                <path d="M4 48H116M60 7V90" opacity=".35" />
                <path d="M4 48 Q32 -22 60 48 T116 48" strokeWidth="3" />
                <path d="M37 9L87 93" strokeDasharray="4 4" />
                <circle cx="60" cy="48" r="4" fill="currentColor" />
              </>
            ) : i === 1 ? (
              <>
                {[0, 60, 120].map((t) => (
                  <ellipse key={t} rx="48" ry="16" cx="60" cy="48" transform={'rotate(' + t + ' 60 48)'} />
                ))}
                <circle cx="60" cy="48" r="6" fill="currentColor" />
                <circle cx="108" cy="48" r="4" fill="currentColor" />
              </>
            ) : (
              <>
                {[
                  [25, 29],
                  [83, 13],
                  [96, 71],
                  [43, 83],
                ].map(([x, y]) => (
                  <g key={x}>
                    <path d={'M60 48L' + x + ' ' + y} strokeWidth="4" />
                    <circle cx={x} cy={y} r="8" fill="var(--surface)" />
                  </g>
                ))}
                <circle cx="60" cy="48" r="15" fill="currentColor" />
              </>
            )}
          </svg>
        </Link>
      ))}
    </div>
  )
}
