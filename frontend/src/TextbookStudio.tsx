import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BookOpenText, ChartNoAxesCombined, Library, Send, Sparkles, Upload } from 'lucide-react'
import { api, errorMessage } from './api'
import {
  ErrorNotice,
  Empty,
  Loading,
  MathText,
  Modal,
  PageTitle,
  ProvinceOptions,
  useLoad,
  useWorkspace,
} from './ui'
import { MarkdownMath } from './MarkdownMath'
import { SubjectFilter, subjects, useInitialSubject } from './student/Practice'
import type { TextbookImportTextRequest, TextbookExplainRequest, TextbookLectureMessageOut } from './types'
import { streamLecture } from './lecture'
import './textbooks.css'

type Subject = NonNullable<TextbookImportTextRequest['subject']>
interface Book {
  source_origin: string
  id: number
  owner_id: string
  is_public: boolean
  title: string
  subject: Subject
  chapter_count: number
  char_count: number
  grade_hint: string
  has_analysis: boolean
}
interface Analysis {
  overview: string
  difficulty_profile: string
  core_formulas: string[]
  study_roadmap: string[]
  chapter_weights: {
    chapter_index: number
    title: string
    weight: string
    estimated_minutes: number
    focus: string
  }[]
  exam_strategy: string
  mode: string
}
interface Detail extends Book {
  chapters: { index: number; title: string; content: string }[]
  analysis: Analysis | null
}
const root = '/api/textbooks'
const styles = { intuitive: '零门槛直觉精讲', exam_sprint: '高考压轴速讲', derivation: '严格推导建构' }
const modeLabel = (s: string) => (s === 'live_llm' ? '实时大模型' : '内置演示引擎')

function ImportBook({
  subject,
  close,
  done,
}: {
  subject: string
  close: () => void
  done: (b: Book) => void
}) {
  const { user, provinces } = useWorkspace()
  const [paste, toggle] = useState(false),
    [title, name] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const [sub, choose] = useState(subject || 'math')
  async function submit(form: HTMLFormElement) {
    const fd = new FormData(form)
    fd.set('subject', sub)
    fd.set('title', title.trim())
    const body: TextbookImportTextRequest = {
      title: title.trim(),
      subject: sub as Subject,
      province_code: String(fd.get('province_code')),
      grade_hint: String(fd.get('grade_hint')),
      content_text: String(fd.get('content_text') || ''),
    }
    wait(true)
    fail('')
    try {
      const { data } = await api.post<Book>(root + (paste ? '/import-text' : '/upload'), paste ? body : fd, {
        timeout: 240000,
      })
      done(data)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      title="导入整本课本"
      onClose={() => {
        if (!busy) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit(e.currentTarget)
        }}
      >
        <fieldset className="stack" disabled={busy}>
          <p className="muted text-sm">
            {user.role === 'teacher'
              ? '教师导入的课本会对平台所有用户公开，请仅上传可公开分享的材料。'
              : '导入的课本仅自己可见。'}{' '}
            请保留章标题。扫描版 PDF 需先识别文字。
          </p>
          <div className="subjects self-start">
            {['上传文件', '粘贴文本'].map((s, i) => (
              <button
                key={s}
                type="button"
                aria-pressed={paste === !!i}
                onClick={() => {
                  toggle(!!i)
                  fail('')
                }}
              >
                {s}
              </button>
            ))}
          </div>
          {paste ? (
            <textarea
              className="field"
              aria-label="课本正文"
              placeholder="粘贴至少 50 字，保留章标题或 Markdown 标题以便自动分章。"
              name="content_text"
              rows={7}
              minLength={50}
              maxLength={300000}
              required
            />
          ) : (
            <label>
              PDF、DOCX、TXT 或 MD
              <input
                type="file"
                required
                name="file"
                accept=".pdf,.docx,.txt,.md"
                className="field w-full"
                onChange={(e) => {
                  if (!title) name(e.target.files?.[0]?.name.replace(/\.[^.]+$/, '') || '')
                }}
              />
            </label>
          )}
          <label>
            课本名称
            <input
              className="field w-full"
              value={title}
              onChange={(e) => name(e.target.value)}
              minLength={2}
              maxLength={200}
              required
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <SubjectFilter all={false} value={sub} onChange={choose} />
            <select
              className="field"
              name="province_code"
              aria-label="考区"
              defaultValue={user.province_code}
            >
              <ProvinceOptions provinces={provinces} />
            </select>
          </div>
          <label>
            适用年级
            <input
              className="field w-full"
              name="grade_hint"
              defaultValue={user.grade || '高一至高三'}
              maxLength={32}
            />
          </label>
          <ErrorNotice error={error} />
          <button className="btn primary" disabled={title.trim().length < 2}>
            {busy ? '正在解析课本…' : '导入并自动分章'}
          </button>
        </fieldset>
      </form>
    </Modal>
  )
}

export default function TextbookStudio() {
  const [params, set] = useSearchParams()
  const subject = useInitialSubject(),
    id = Number(params.get('book'))
  const [show, open] = useState(false)
  const books = useLoad(
    async () =>
      id ? undefined : (await api.get<Book[]>(root, { params: { subject: subject || undefined } })).data,
    [id, subject],
  )
  const shelf: Record<string, string> = subject ? { subject } : {}
  function read(b: Book) {
    open(false)
    set({ subject: b.subject, book: String(b.id) })
  }
  if (id > 0) return <Reader key={id} id={id} back={() => set(shelf)} />
  return (
    <div className="stack">
      <PageTitle title="AI 课本精讲馆" description="选择一章，跟着原文看推导、查公式，随时提问。">
        <SubjectFilter value={subject} onChange={(s) => set(s ? { subject: s } : {})} />
        <button className="btn primary" onClick={() => open(true)}>
          <Upload />
          导入整本课本
        </button>
      </PageTitle>
      <ErrorNotice error={books.error} retry={books.reload} />
      {books.loading && <Loading />}
      {books.data?.length === 0 && (
        <Empty title="这个学科还没有课本" description="导入课本后，系统会自动划分章节。" />
      )}
      <div className="shelf">
        {books.data?.map((b) => (
          <article key={b.id} className={'book-cover ' + b.subject}>
            <div className="row justify-between">
              <span>
                {b.source_origin.includes('内置') ? '内置精讲' : b.is_public ? '教师共享' : '我的课本'} ·{' '}
                {subjects[b.subject]}
              </span>
              <BookOpenText />
            </div>
            <h2>
              <MathText text={b.title} />
            </h2>
            <small>
              {b.grade_hint}　{b.chapter_count} 章 · {b.char_count.toLocaleString()} 字
            </small>
            <div className="row">
              <button className="btn primary" onClick={() => read(b)}>
                进入精讲课堂
              </button>
              <button
                className="link"
                onClick={() => set({ subject: b.subject, book: String(b.id), view: 'analysis' })}
              >
                全书分析
              </button>
            </div>
          </article>
        ))}
      </div>
      {show && <ImportBook subject={subject} close={() => open(false)} done={read} />}
    </div>
  )
}

function Reader({ id, back }: { id: number; back: () => void }) {
  const [params, set] = useSearchParams()
  const { user, notify } = useWorkspace()
  const book = useLoad(async () => (await api.get<Detail>(root + '/' + id)).data, [id])
  const b = book.data
  const [analysis, update] = useState<Analysis>()
  const [removing, check] = useState(false)
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  const report = analysis ?? b?.analysis
  const analyzing = params.get('view') === 'analysis'
  const chapter = b?.chapters.find((c) => c.index === Number(params.get('chapter'))) ?? b?.chapters[0]
  function view(index?: number) {
    const next = new URLSearchParams(params)
    if (index == null) next.set('view', 'analysis')
    else {
      next.delete('view')
      next.set('chapter', String(index))
    }
    set(next)
    window.scrollTo(0, 0)
  }
  async function analyze() {
    wait(true)
    fail('')
    try {
      update((await api.post<Analysis>(root + '/' + id + '/analyze', null, { timeout: 180000 })).data)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  async function remove() {
    if (!b || removing || !confirm('确认删除导入的课本？此操作无法撤销。')) return
    check(true)
    try {
      // The current SQLite endpoint fails to delete a book with dependent messages.
      // Check in bounded batches, stopping as soon as we find history.
      for (let i = 0; i < b.chapters.length; i += 4) {
        const histories = await Promise.all(b.chapters.slice(i, i + 4).map((c) => getHistory(id, c.index)))
        if (histories.some((messages) => messages.length)) {
          notify('这本课本有讲解记录，当前服务暂不支持一并删除。课本和记录均已保留。', 'error')
          return
        }
      }
      await api.delete(root + '/' + id)
      back()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      check(false)
    }
  }
  return (
    <div className="stack">
      <div className="row">
        <button className="link mr-auto" onClick={back}>
          <Library size={18} />
          返回书架
        </button>
        {b && (
          <>
            <Link className="btn" to={'/subjects/' + b.subject}>
              {subjects[b.subject]}馆
            </Link>
            <button className="btn" onClick={() => (analyzing ? view(chapter?.index ?? 0) : view())}>
              <ChartNoAxesCombined />
              {analyzing ? '返回精讲课堂' : '整书深度分析'}
            </button>
            {!b.source_origin.includes('内置') && b.owner_id === user.id && (
              <button className="link" disabled={removing || busy} onClick={remove}>
                {removing ? '检查讲解记录…' : '删除课本'}
              </button>
            )}
          </>
        )}
      </div>
      <ErrorNotice error={book.error} retry={book.reload} />
      {book.loading && <Loading />}
      {b && (
        <>
          <h1 className="book-title">
            <MathText text={b.title} />
          </h1>
          {analyzing ? (
            <>
              <div className="row">
                <button disabled={busy} className="btn primary" onClick={analyze}>
                  <Sparkles />
                  {busy ? '正在分析全书…' : report ? '重新分析全书' : '开始全书分析'}
                </button>
                {report && (
                  <span className="muted">
                    {modeLabel(report.mode)} · {b.chapter_count} 章
                  </span>
                )}
              </div>
              <ErrorNotice error={error} />
              {report && <BookReport data={report} book={b} view={view} />}
            </>
          ) : chapter ? (
            <div className="classroom">
              <aside className="toc">
                <h2>章节目录 · {b.chapter_count}</h2>
                {b.chapters.map((c) => (
                  <button
                    aria-pressed={chapter.index === c.index}
                    key={c.index}
                    onClick={() => view(c.index)}
                  >
                    <MathText text={c.title} />
                  </button>
                ))}
              </aside>
              <article className="book-page">
                <h2>
                  <MathText text={chapter.title} />
                </h2>
                <MarkdownMath markdown={chapter.content} />
              </article>
              <Lecture key={chapter.index} id={id} index={chapter.index} />
            </div>
          ) : (
            <Empty title="没有可用章节，请检查课本文件" />
          )}
        </>
      )}
    </div>
  )
}

function BookReport({ data: d, book, view }: { data: Analysis; book: Detail; view: (n: number) => void }) {
  const ratios = Array.from(String(d.difficulty_profile).matchAll(/(\d+(?:\.\d+)?)\s*%/g), (m) =>
    Number(m[1]),
  )
  return (
    <div className="stack">
      <section className="card stack">
        <h2 className="section-title">全书脉络与难度分布</h2>
        <MarkdownMath markdown={d.overview} />
        <div>
          <div className="ratio">
            {ratios.map((value, i) => (
              <i key={i} style={{ flex: value }} />
            ))}
          </div>
          <MathText text={String(d.difficulty_profile || '')} />
        </div>
        <h3>核心公式索引</h3>
        <div className="row">
          {Array.isArray(d.core_formulas) &&
            d.core_formulas.map((f, i) => (
              <MathText
                key={i}
                className="formula-tile"
                text={/^\s*(\$|\\[([])/.test(f) ? f : '$' + f + '$'}
              />
            ))}
        </div>
      </section>
      <section className="card stack">
        <h2 className="section-title">学习路线</h2>
        <div className="roadmap">
          {Array.isArray(d.study_roadmap) &&
            d.study_roadmap.map((s, i) => <MarkdownMath key={i} markdown={s} />)}
        </div>
        <MarkdownMath markdown={d.exam_strategy || ''} />
      </section>
      <section className="card">
        <h2 className="section-title mb-4">高考权重与建议学时</h2>
        {book.chapters.map((c) => {
          const w =
            Array.isArray(d.chapter_weights) && d.chapter_weights.find((w) => w.chapter_index === c.index)
          return (
            <button
              className="row w-full text-left py-3 border-t border-line"
              key={c.index}
              onClick={() => view(c.index)}
            >
              <MathText className="mr-auto text-brand" text={c.title} />
              {w ? (
                <>
                  <span className="badge teal">{w.weight}</span>
                  {w.estimated_minutes} 分钟
                </>
              ) : (
                <span className="muted">暂无分析</span>
              )}
            </button>
          )
        })}
      </section>
    </div>
  )
}

async function getHistory(id: number, index: number) {
  return (
    await api.get<TextbookLectureMessageOut[]>(root + '/' + id + '/lectures', {
      params: { chapter_index: index },
    })
  ).data
}

function Lecture({ id, index }: { id: number; index: number }) {
  const { settings } = useWorkspace()
  const [style, choose] = useState<NonNullable<TextbookExplainRequest['style']>>('intuitive')
  const [question, ask] = useState(''),
    [error, fail] = useState(''),
    [pending, setPending] = useState(''),
    [mode, setMode] = useState('')
  const [text, setText] = useState('')
  const request = useRef<AbortController>(),
    feed = useRef<HTMLDivElement>(null)
  const history = useLoad(() => getHistory(id, index), [id, index])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [text, history.data, pending])
  async function start(q = '') {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    fail('')
    setPending(q || styles[style])
    setMode('')
    setText('')
    let full = '',
      shown = 0,
      frame = 0
    // The demo API can deliver the entire lecture in a single network packet.
    function reveal() {
      shown = Math.min(full.length, shown + Math.max(2, Math.ceil((full.length - shown) / 35)))
      setText(full.slice(0, shown))
      if (shown < full.length) frame = requestAnimationFrame(reveal)
      else frame = 0
    }
    try {
      await streamLecture(id, { chapter_index: index, style, question: q }, controller.signal, (delta, m) => {
        full += delta
        setMode(m)
        if (!frame) frame = requestAnimationFrame(reveal)
      })
      while (shown < full.length && !controller.signal.aborted) await new Promise((r) => setTimeout(r, 35))
      if (q) ask('')
    } catch (e) {
      if (!controller.signal.aborted) fail(errorMessage(e))
    } finally {
      cancelAnimationFrame(frame)
      request.current = undefined
      setPending('')
      setText('')
      history.reload()
    }
  }
  return (
    <section className="lecture stack">
      <div className="row justify-between">
        <h2 className="row">
          <Sparkles size={18} />
          AI 实时讲解台
        </h2>
        <button className="link text-xs" onClick={() => settings('model')}>
          模型设置
        </button>
      </div>
      <select
        className="field w-full"
        aria-label="讲解风格"
        value={style}
        disabled={!!pending}
        onChange={(e) => choose(e.target.value as typeof style)}
      >
        {Object.entries(styles).map(([v, t]) => (
          <option value={v} key={v}>
            {t}
          </option>
        ))}
      </select>
      <button
        className="btn primary"
        disabled={history.loading && !pending}
        onClick={() => (pending ? request.current?.abort() : start())}
      >
        {pending ? '停止讲解' : '开始实时讲解本章'}
      </button>
      <div className="lecture-feed" ref={feed}>
        <ErrorNotice error={history.error} retry={history.reload} />
        {!history.loading && !history.data?.length && !pending && (
          <p className="muted">选择讲解风格，或直接提问。讲解记录按章节保存。</p>
        )}
        {history.data?.map((m) => (
          <article key={m.id} className={m.role === 'user' ? 'from-me' : ''}>
            <small>{m.role === 'user' ? '我' : modeLabel(m.mode)}</small>
            <MarkdownMath
              markdown={m.content.replace(
                /「(intuitive|exam_sprint|derivation)」/g,
                (_, key: keyof typeof styles) => '「' + styles[key] + '」',
              )}
            />
          </article>
        ))}
        {pending && (
          <article>
            <small>
              <MathText text={pending} /> · {mode ? modeLabel(mode) : '正在连接…'}
            </small>
            <MarkdownMath markdown={text} streaming />
          </article>
        )}
      </div>
      <ErrorNotice error={error} />
      <form
        className="chatbox"
        onSubmit={(e) => {
          e.preventDefault()
          if (question.trim()) void start(question.trim())
        }}
      >
        <textarea
          aria-label="本章追问"
          rows={2}
          maxLength={2000}
          placeholder="这一步为什么成立？"
          disabled={!!pending}
          value={question}
          onChange={(e) => ask(e.target.value)}
        />
        <button className="icon-btn" aria-label="发送追问" disabled={!question.trim() || !!pending}>
          <Send size={18} />
        </button>
      </form>
    </section>
  )
}
