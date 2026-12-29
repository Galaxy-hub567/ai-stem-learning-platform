import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  BookOpen,
  BookOpenText,
  ChevronDown,
  Plus,
  ChartNoAxesCombined,
  Check,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Film,
  Library,
  Maximize2,
  Minimize2,
  PanelLeft,
  RotateCcw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { api, canonicalServerKey, errorMessage, getActiveBaseUrl } from './api'
import {
  ErrorNotice,
  Empty,
  Loading,
  MathText,
  Modal,
  useLoad,
  useWorkspace,
} from './ui'
import { MarkdownMath } from './MarkdownMath'
import ModelSwitcher from './ModelSwitcher'
import DynamicSimPlayer from './DynamicSimPlayer'
import { confirmAction, ScrollArea, SegmentedControl, SelectField, TactileButton } from './design'
import { subjects, useInitialSubject } from './student/Practice'
import type {
  TextbookExplainRequest,
  TextbookImportLectureRequest,
  TextbookImportTextRequest,
  TextbookLectureMessageOut,
} from './types'
import { streamLecture } from './lecture'
import { FolioFigure } from './design/FolioFigure'
import './textbooks.css'

type Subject = NonNullable<TextbookImportTextRequest['subject']>
type LectureStyle = NonNullable<TextbookExplainRequest['style']>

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
const styles: Record<LectureStyle, string> = {
  intuitive: '直观讲解',
  exam_sprint: '考前复习',
  derivation: '逐步推导',
}

const subjectOptions = Object.entries(subjects).map(([value, label]) => ({ value, label }))

function modeLabel(mode: string) {
  if (mode === 'chatgpt_web') return '外部讲解'
  return mode === 'demo_engine' ? '示例讲解' : '本章讲解'
}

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
  const [paste, toggle] = useState(false)
  const [title, name] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [sub, choose] = useState(subject || 'math')
  const [province, setProvince] = useState(user.province_code || 'ALL')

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
        timeout: 0,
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
          <SegmentedControl
            ariaLabel="导入方式"
            className="self-start"
            value={paste ? 'text' : 'file'}
            options={[{ value: 'file', label: '上传文件' }, { value: 'text', label: '粘贴文本' }]}
            onChange={(method) => { toggle(method === 'text'); fail('') }}
          />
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
              PDF（含扫描版）、DOCX、PPTX、TXT/MD 或笔记图片
              <input
                type="file"
                required
                name="file"
                accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.c,.h,.cpp,.py,.java,.js,.ts,.tex"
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
            <SelectField ariaLabel="学科" value={sub} options={subjectOptions} onChange={choose} disabled={busy} />
            <SelectField
              name="province_code"
              ariaLabel="考区"
              value={province}
              disabled={busy}
              onChange={setProvince}
              options={[
                { value: 'ALL', label: '全国通用' },
                ...provinces.filter((p) => p.code !== 'ALL').map((p) => ({
                  value: p.code, label: p.name, group: p.exam_region,
                })),
              ]}
            />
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

function ImportChatGPTModal({
  bookId,
  chapterIndex,
  chapterTitle,
  defaultQuestion,
  onClose,
  onSaved,
}: {
  bookId: number
  chapterIndex: number
  chapterTitle: string
  defaultQuestion: string
  onClose: () => void
  onSaved: () => void
}) {
  const [question, setQuestion] = useState(defaultQuestion || `请用清晰直觉的方式精讲《${chapterTitle}》`)
  const [answerMd, setAnswerMd] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!answerMd.trim()) return
    setBusy(true)
    setError('')
    try {
      const payload: TextbookImportLectureRequest = {
        chapter_index: chapterIndex,
        question: question.trim(),
        answer_md: answerMd.trim(),
        source_label: '外部讲解',
      }
      await api.post(root + '/' + bookId + '/import-lecture', payload)
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="保存外部讲解" onClose={() => !busy && onClose()}>
      <form className="stack" onSubmit={save}>
        <p className="muted text-sm leading-6">
          粘贴外部讲解，保存后可在本章对话中查阅。
        </p>
        <label className="grid gap-1.5">
          提问主题
          <input
            className="field w-full"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={2000}
          />
        </label>
        <label className="grid gap-1.5">
          讲解正文（支持 Markdown 与 LaTeX 公式）
          <textarea
            className="field w-full"
            rows={9}
            required
            minLength={4}
            placeholder="粘贴讲解内容…"
            value={answerMd}
            onChange={(e) => setAnswerMd(e.target.value)}
          />
        </label>
        <ErrorNotice error={error} />
        <div className="row justify-end">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn primary" disabled={busy || answerMd.trim().length < 4}>
            <ClipboardPaste size={16} />
            {busy ? '正在存档…' : '保存到本章课堂'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

type ReadingPlace = { bookId: number; index: number; chapter: string }
const readingKey = (userId: string, baseUrl: string = getActiveBaseUrl()) =>
  `orrery:textbooks:last:${canonicalServerKey(baseUrl)}:${userId}`

function lastRead(userId: string, baseUrl: string = getActiveBaseUrl()): ReadingPlace | null {
  try {
    const place = JSON.parse(localStorage.getItem(readingKey(userId, baseUrl)) || 'null')
    return Number.isInteger(place?.bookId) && Number.isInteger(place.index) && typeof place.chapter === 'string'
      ? place : null
  } catch {
    return null
  }
}

function ShelfBook({ book, read, number }: { number: number; book: Book; read: (book: Book, index?: number) => void }) {
  const [preview, setPreview] = useState<'closed' | 'open'>('closed')
  const [requested, setRequested] = useState(false)
  const contents = useLoad(async () => {
    if (!requested) return
    const { data } = await api.get<Detail>(root + '/' + book.id)
    return data.chapters.map(({ index, title }) => ({ index, title }))
  }, [book.id, requested])
  const builtIn = book.source_origin.includes('内置')
  const title = builtIn ? book.title.replace(/^.*? · /, '').replace(/全本精讲（.*）$/, '') : book.title
  const topics = builtIn ? book.title.match(/全本精讲（(.*)）$/)?.[1] : undefined
  return (
    <article
      className={'shelf-book shelf-book--' + book.subject}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPreview('closed') }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.currentTarget.querySelector('button')?.focus()
          setPreview('closed')
        }
      }}
    >
      <button className="shelf-cover" onClick={() => read(book)} title={book.title}>
        <FolioFigure instrument={book.subject === 'math' ? 'compass' : book.subject === 'chemistry' ? 'flask' : 'quadrant'}/>
        <span className="shelf-byline">
          <span>fig. {String(number).padStart(2,'0')}</span>
          {subjects[book.subject]} · {builtIn ? book.title.split(' · ')[0] : book.is_public ? '教师共享' : '我的课本'}
          <BookOpenText size={17} />
        </span>
        <strong><MathText text={title} /></strong>
        {topics && <span className="shelf-topics">{topics}</span>}
      </button>
      <div className="shelf-imprint">
        <span>{book.grade_hint} · {book.chapter_count} 章</span>
        <button className="link" aria-expanded={preview !== 'closed'} aria-controls={'contents-' + book.id}
          onClick={() => {
            setRequested(true)
            setPreview(preview === 'open' ? 'closed' : 'open')
          }}>
          {preview === 'open' ? '收起' : '目录'} <ChevronDown size={14} />
        </button>
      </div>
      <div id={'contents-' + book.id} className="shelf-preview" hidden={preview === 'closed'}>
        {contents.loading ? <Loading /> : <ErrorNotice error={contents.error} retry={contents.reload} />}
        {!!contents.data?.length && (
          <ScrollArea maxHeight={250} ariaLabel={book.title + '目录'}>
            {contents.data.map((chapter) => (
              <button key={chapter.index} onClick={() => read(book, chapter.index)}>
                <MathText text={chapter.title} />
              </button>
            ))}
          </ScrollArea>
        )}
        {contents.data?.length === 0 && <p className="muted">暂无章节</p>}
      </div>
    </article>
  )
}

export default function TextbookStudio() {
  const [params, set] = useSearchParams()
  const { user } = useWorkspace()
  const subject = useInitialSubject()
  const id = Number(params.get('book'))
  const [show, open] = useState(false)
  const [search, setSearch] = useState('')
  const books = useLoad(
    async () =>
      id > 0 ? undefined : (await api.get<Book[]>(root, { params: { subject: subject || undefined } })).data,
    [id, subject, user.id],
  )
  const shelf: Record<string, string> = subject ? { subject } : {}

  function read(b: Book, index = 0) {
    open(false)
    set({ ...shelf, book: String(b.id), chapter: String(index) })
  }

  const activeBaseUrl = getActiveBaseUrl()
  if (id > 0) {
    return <Reader key={`${canonicalServerKey(activeBaseUrl)}:${user.id}:${id}`} id={id} back={() => set(shelf)} />
  }

  const matching = books.data?.filter(b => [b.title,b.grade_hint,subjects[b.subject],b.source_origin]
    .join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const place = lastRead(user.id, activeBaseUrl)
  const recent = place && books.data?.find((b) => b.id === place.bookId && place.index < b.chapter_count)
  return (
    <div className="textbook-library stack">
      <nav className="row text-[13px] muted" aria-label="面包屑">
        <Link to="/explore" className="hover:underline">探索</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">选课本与章节</span>
      </nav>
      <header className="folio-heading">
        <FolioFigure instrument="books" />
        <h1>我的书架</h1>
        <TactileButton variant="outline" iconLeft={<Plus size={15} />} onClick={() => open(true)}>
          导入课本
        </TactileButton>
      </header>
      {place && recent && (
        <button className="shelf-resume" onClick={() => read(recent, place.index)}>
          <BookOpen size={17} />
          <strong>继续阅读</strong>
          <span className="truncate"><MathText text={recent.title} /></span>
          <span className="truncate"><MathText text={place.chapter} /></span>
          <ArrowRight size={16} />
        </button>
      )}
      <div className="row justify-between">
        <SegmentedControl
          options={[{ value: 'all', label: '全部' }, ...subjectOptions]}
          ariaLabel="按学科筛选课本"
          value={subject || 'all'}
          onChange={(value) => set(value === 'all' ? {} : { subject: value })}
        />
        <div className="folio-search">
          <input className="field" type="search" aria-label="搜索书架" placeholder="书名、年级或来源" value={search} onChange={e=>setSearch(e.target.value)}/>
          <span role="status">{matching?.length ?? 0} 册</span>
        </div>
      </div>
      <ErrorNotice error={books.error} retry={books.reload} />
      {books.loading && <Loading />}
      {!books.loading && !books.error && matching?.length === 0 && <section className="folio-blank">
        <Empty motif={search ? 'lens' : 'ruler'} title={search ? '没有匹配的课本' : subject ? '这门学科还没有课本' : '书架上还没有课本'}
          description={search ? '试试更短的书名，或查看所有学科。' : '导入电子课本后，就可以按章节阅读、提问和整理笔记。'} />
        <div className="folio-empty-action">
          {(subject || search) && <button onClick={() => {setSearch(''); set({})}}>清除筛选</button>}
          <Link to={user.role === 'teacher' ? '/teacher/resources' : '/knowledge'}>浏览教学资源 <ArrowRight size={16}/></Link>
        </div>
      </section>}
      <div className="textbook-shelf">
        {matching?.map((book,i) => <ShelfBook number={i+1} key={book.id} book={book} read={read} />)}
      </div>
      {show && <ImportBook subject={subject} close={() => open(false)} done={read} />}
    </div>
  )
}

function Reader({ id, back }: { id: number; back: () => void }) {
  const [params, set] = useSearchParams()
  const { user, provinces, notify } = useWorkspace()
  const book = useLoad(async () => (await api.get<Detail>(root + '/' + id)).data, [id])
  const b = book.data
  const [analysis, update] = useState<Analysis>()
  const [removing, setRemoving] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(() => !window.matchMedia('(max-width: 820px)').matches)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [chapterQuery, setChapterQuery] = useState('')
  const [showImportBook, setShowImportBook] = useState(false)

  const report = analysis ?? b?.analysis
  const analyzing = params.get('view') === 'analysis'
  const chapter = b?.chapters.find((c) => c.index === Number(params.get('chapter'))) ?? b?.chapters[0]
  const provName = provinces.find((p) => p.code === user.province_code)?.name || user.province_code

  const activeBaseUrl = getActiveBaseUrl()
  useEffect(() => {
    if (!chapter || analyzing) return
    const place: ReadingPlace = { bookId: id, index: chapter.index, chapter: chapter.title }
    try {
      localStorage.setItem(readingKey(user.id, activeBaseUrl), JSON.stringify(place))
    } catch {
      // Private browsing may disallow persistent bookmarks.
    }
  }, [id, user.id, activeBaseUrl, chapter, analyzing])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      if (sourceOpen) setSourceOpen(false)
      else if (sidebarOpen && window.matchMedia('(max-width: 820px)').matches) setSidebarOpen(false)
      else if (fullscreen) setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen, sourceOpen, sidebarOpen])

  function view(index?: number) {
    if (window.matchMedia('(max-width: 820px)').matches) setSidebarOpen(false)
    const next = new URLSearchParams(params)
    if (index == null) next.set('view', 'analysis')
    else {
      next.delete('view')
      next.set('chapter', String(index))
    }
    set(next)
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
    if (!b || removing) return
    if (!(await confirmAction({
      title: '删除《' + b.title + '》？',
      description: '将一并删除本书的讲解记录，删除后无法恢复。',
      confirmLabel: '删除课本',
      tone: 'danger',
    }))) return
    setRemoving(true)
    try {
      await api.delete(root + '/' + id)
      notify('已删除课本')
      back()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setRemoving(false)
    }
  }

  if (book.loading && !b) return <Loading />
  if (book.error && !b) {
    return (
      <div className="stack">
        <button className="link self-start" onClick={back}>
          <Library size={18} />
          返回书架
        </button>
        <ErrorNotice error={book.error} retry={book.reload} />
      </div>
    )
  }
  if (!b) return null
  const matches = b.chapters.filter(c => [String(c.index+1).padStart(2,'0'),c.title]
    .join(' ').toLowerCase().includes(chapterQuery.trim().toLowerCase()))

  return (
    <div className={'gpt-studio' + (fullscreen ? ' is-fullscreen' : '')}>
      {sidebarOpen && (
        <button className="reader-scrim" aria-label="关闭章节目录" onClick={() => setSidebarOpen(false)} />
      )}
      {sidebarOpen && (
        <aside className="gpt-sidebar" aria-label="课本章节导航">
          <div className="gpt-sidebar-top">
            <button className="gpt-nav-btn" onClick={back} title="返回课本书架">
              <Library size={16} />
              <span>返回书架</span>
            </button>
            <button
              className="icon-btn"
              title="导入新课本"
              aria-label="导入新课本"
              onClick={() => setShowImportBook(true)}
            >
              <Upload size={16} />
            </button>
            <button className="icon-btn reader-close" aria-label="收起目录" onClick={() => setSidebarOpen(false)}><X size={16} /></button>
          </div>

          <div className="gpt-book-meta">
            <span className="badge blue">
              {subjects[b.subject]} · {b.chapter_count} 章
            </span>
            <h2>
              <MathText text={b.title} />
            </h2>
          </div>

          <div className="gpt-sidebar-actions">
            <button
              className={'gpt-chapter-btn' + (analyzing ? ' is-active' : '')}
              onClick={() => view()}
            >
              <ChartNoAxesCombined size={15} />
              <span>全书分析与复习路线</span>
            </button>
            <Link className="gpt-chapter-btn" to={'/subjects/' + b.subject}>
              <BookOpenText size={15} />
              <span>前往{subjects[b.subject]}可视化实验室</span>
            </Link>
          </div>

          <div className="gpt-chapter-heading">章节目录 · {matches.length}
            <input type="search" className="field" placeholder="查找章节名或序号" aria-label="搜索章节" value={chapterQuery}
              onChange={e => setChapterQuery(e.target.value)} />
          </div>
          <nav className="gpt-chapter-list">
            {!matches.length && <div className="folio-status">没有匹配章节<button onClick={()=>setChapterQuery('')}>清除搜索</button></div>}
            {matches.map((c) => {
              const active = !analyzing && chapter?.index === c.index
              return (
                <button
                  key={c.index}
                  className={'gpt-chapter-btn' + (active ? ' is-active' : '')}
                  aria-pressed={active}
                  onClick={() => view(c.index)}
                >
                  <span className="gpt-ch-idx">{String(c.index + 1).padStart(2, '0')}</span>
                  <span className="truncate">
                    <MathText text={c.title} />
                  </span>
                </button>
              )
            })}
          </nav>

          <div className="gpt-sidebar-foot">
            {!b.source_origin.includes('内置') && b.owner_id === user.id && (
              <button className="gpt-danger-link" disabled={removing} onClick={remove}>
                <Trash2 size={14} />
                {removing ? '正在删除…' : '删除此课本'}
              </button>
            )}
          </div>
        </aside>
      )}

      <div className="gpt-main">
        {analyzing ? (
          <div className="gpt-analysis-wrap">
            <header className="gpt-header">
              <button
                className="icon-btn"
                aria-label="切换侧栏"
                onClick={() => setSidebarOpen((v) => !v)}
              >
                <PanelLeft size={18} />
              </button>
              <strong className="truncate">全书分析 · {b.title}</strong>
              <div className="gpt-header-right">
                <button disabled={busy} className="btn primary" onClick={analyze}>
                  <BookOpenText size={15} />
                  {busy ? '正在分析全书…' : report ? '重新分析全书' : '开始全书分析'}
                </button>
                <button className="btn" onClick={() => view(chapter?.index ?? 0)}>
                  返回章节精讲
                </button>
                <button
                  className="icon-btn"
                  title={fullscreen ? '退出全屏' : '全屏阅读'}
                  onClick={() => setFullscreen((v) => !v)}
                >
                  {fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                </button>
              </div>
            </header>
            <div className="gpt-analysis-scroll">
              <div className="gpt-analysis-inner stack">
                {report && (
                  <p className="muted text-sm">
                    共 {b.chapter_count} 章{report.mode === 'demo_engine' ? ' · 示例分析' : ''}
                  </p>
                )}
                <ErrorNotice error={error} />
                {report ? (
                  <BookReport data={report} book={b} view={view} />
                ) : (
                  <Empty
                    title="尚未生成全书结构分析"
                    description="选择「开始全书分析」，整理核心公式、章节重点与复习顺序。"
                  />
                )}
              </div>
            </div>
          </div>
        ) : chapter ? (
          <ChatLectureStage
            key={`${id}-${chapter.index}`}
            book={b}
            chapter={chapter}
            provName={provName}
            grade={user.grade}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            sourceOpen={sourceOpen}
            onToggleSource={() => setSourceOpen((v) => !v)}
            fullscreen={fullscreen}
            onToggleFullscreen={() => setFullscreen((v) => !v)}
          />
        ) : (
          <div className="p-8">
            <Empty title="没有可用章节，请检查课本文件" />
          </div>
        )}
      </div>

      {!analyzing && chapter && sourceOpen && (
        <aside className="gpt-ref-drawer" aria-label="课本原文对照">
          <div className="gpt-ref-head">
            <div className="row min-w-0">
              <BookOpen size={16} className="text-[var(--blue)]" />
              <strong className="truncate">课本原文对照</strong>
            </div>
            <button
              className="icon-btn"
              aria-label="关闭原文对照"
              onClick={() => setSourceOpen(false)}
            >
              <X size={17} />
            </button>
          </div>
          <div className="gpt-ref-body">
            <h3>
              <MathText text={chapter.title} />
            </h3>
            <MarkdownMath markdown={chapter.content} />
          </div>
        </aside>
      )}

      {showImportBook && (
        <ImportBook
          subject={b.subject}
          close={() => setShowImportBook(false)}
          done={(nb) => {
            setShowImportBook(false)
            set({ subject: nb.subject, book: String(nb.id) })
          }}
        />
      )}
    </div>
  )
}

function ChatLectureStage({
  book,
  chapter,
  provName,
  grade,
  sidebarOpen,
  onToggleSidebar,
  sourceOpen,
  onToggleSource,
  fullscreen,
  onToggleFullscreen,
}: {
  book: Detail
  chapter: { index: number; title: string; content: string }
  provName: string
  grade: string
  sidebarOpen: boolean
  onToggleSidebar: () => void
  sourceOpen: boolean
  onToggleSource: () => void
  fullscreen: boolean
  onToggleFullscreen: () => void
}) {
  const { notify } = useWorkspace()
  const [style, chooseStyle] = useState<LectureStyle>('intuitive')
  const [question, setQuestion] = useState('')
  const [error, fail] = useState('')
  const [pendingPrompt, setPendingPrompt] = useState('')
  const [liveMode, setLiveMode] = useState('')
  const [streamText, setStreamText] = useState('')
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null)
  const [clearing, setClearing] = useState(false)
  const [showImportWeb, setShowImportWeb] = useState(false)
  const [autoVisual, setAutoVisual] = useState(false)

  const requestRef = useRef<AbortController>()
  const feedRef = useRef<HTMLDivElement>(null)
  const history = useLoad(() => getHistory(book.id, chapter.index), [book.id, chapter.index])

  useEffect(() => () => requestRef.current?.abort(), [])
  useEffect(() => {
    const el = feedRef.current
    if (el && (pendingPrompt || history.data?.length)) el.scrollTop = el.scrollHeight
  }, [streamText, history.data, pendingPrompt])

  const starters = [
    {
      title: '理解本章核心概念',
      desc: '从图像和生活例子理解定义',
      style: 'intuitive' as LectureStyle,
      prompt: `请用零门槛直觉精讲风格，结合课本原文系统讲透《${chapter.title}》的核心概念、物理/几何图像与关键易错点。`,
    },
    {
      title: '梳理本省常考题型',
      desc: `结合${provName}考情，整理常见问法与得分点`,
      style: 'exam_sprint' as LectureStyle,
      prompt: `请结合「${provName}」高考考情，帮我系统梳理《${chapter.title}》的高频考法、压轴模型、核心二级结论与阅卷避坑清单。`,
    },
    {
      title: '推导关键公式',
      desc: '从定义出发，逐步说明每次变形',
      style: 'derivation' as LectureStyle,
      prompt: `请用严格推导建构风格，从最基础定义出发，一步步完整推导《${chapter.title}》中的核心公式与关键变形（所有公式用规范 LaTeX）。`,
    },
    {
      title: '练两道例题',
      desc: '先练基础，再试一道高考变式',
      style: 'exam_sprint' as LectureStyle,
      prompt: `请围绕《${chapter.title}》给我出 2 道由浅入深的典型高考风格例题（先给破题启发，再给规范满分步骤与总结）。`,
    },
  ]

  async function sendLecture(customPrompt = '', overrideStyle?: LectureStyle) {
    if (requestRef.current) return
    const activeStyle = overrideStyle ?? style
    if (overrideStyle) chooseStyle(overrideStyle)
    const controller = new AbortController()
    requestRef.current = controller
    fail('')
    const displayUserPrompt =
      customPrompt.trim() || `请用「${styles[activeStyle]}」为我系统讲解《${chapter.title}》`
    setPendingPrompt(displayUserPrompt)
    setLiveMode('')
    setStreamText('')
    if (customPrompt.trim()) setQuestion('')

    let full = ''
    let shown = 0
    let frame = 0
    function reveal() {
      shown = Math.min(full.length, shown + Math.max(3, Math.ceil((full.length - shown) / 24)))
      setStreamText(full.slice(0, shown))
      if (shown < full.length) frame = requestAnimationFrame(reveal)
      else frame = 0
    }

    try {
      await streamLecture(
        book.id,
        { chapter_index: chapter.index, style: activeStyle, question: customPrompt.trim() },
        controller.signal,
        (delta, m) => {
          full += delta
          setLiveMode(m)
          if (!frame) frame = requestAnimationFrame(reveal)
        },
      )
      while (shown < full.length && !controller.signal.aborted) {
        await new Promise((r) => setTimeout(r, 25))
      }
    } catch (e) {
      if (!controller.signal.aborted) fail(errorMessage(e))
    } finally {
      cancelAnimationFrame(frame)
      requestRef.current = undefined
      setPendingPrompt('')
      setStreamText('')
      history.reload()
    }
  }

  async function openInChatGPTWeb() {
    const q = question.trim() || `请用「${styles[style]}」方式，系统讲透本章核心概念、公式推导与${provName}高考高频考法。`
    const fullPrompt = [
      `你是中国高中${subjects[book.subject]}名师，熟悉「${provName}」高考命题风格。`,
      `教材：《${book.title}》｜ 章节：《${chapter.title}》`,
      `学生问题：${q}`,
      `请用清晰的标题、步骤和规范 LaTeX 公式进行互动式精讲，最后给出 1 道检验理解的小追问。`,
      `--- 课本原文节选 ---`,
      chapter.content.slice(0, 3600),
    ].join('\n\n')
    try {
      await navigator.clipboard.writeText(fullPrompt)
      notify('已复制问题与原文节选。返回后可用「回存讲解」保存回答。')
    } catch {
      notify('可用「回存讲解」将网页回答保存到本章。')
    }
    const shortQ = fullPrompt.slice(0, 1800)
    window.open('https://chatgpt.com/?q=' + encodeURIComponent(shortQ), '_blank', 'noopener,noreferrer')
  }

  async function clearThread() {
    if (clearing || !history.data?.length) return
    if (!(await confirmAction({
      title: '清空本章对话？',
      description: '本章的提问和讲解将永久删除，已保存的笔记不受影响。',
      confirmLabel: '清空对话',
      tone: 'danger',
    }))) return
    setClearing(true)
    try {
      await api.delete(root + '/' + book.id + '/lectures', {
        params: { chapter_index: chapter.index },
      })
      notify('已开启全新对话')
      history.reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setClearing(false)
    }
  }

  async function copyMessage(msg: TextbookLectureMessageOut) {
    try {
      await navigator.clipboard.writeText(msg.content)
      setCopiedId(msg.id)
      setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1800)
    } catch {
      notify('复制失败，请手动选中复制', 'error')
    }
  }

  async function saveToNotes(msg: TextbookLectureMessageOut) {
    setSavingNoteId(msg.id)
    try {
      await api.post('/api/notes', {
        title: `${chapter.title} · AI 精讲笔记`,
        subject: book.subject,
        content_md: `> 来源：《${book.title}》 · ${chapter.title}（${modeLabel(msg.mode)}）\n\n${msg.content}`,
        tags: [subjects[book.subject], 'AI课本精讲'],
        pinned: false,
      })
      notify('已保存到「讲义与笔记」工作台')
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setSavingNoteId(null)
    }
  }

  const messages = history.data ?? []
  const isEmpty = !history.loading && messages.length === 0 && !pendingPrompt

  return (
    <div className="gpt-chat-shell">
      <header className="gpt-header">
        <div className="gpt-header-left">
          <button
            className="icon-btn"
            aria-label={sidebarOpen ? '收起章节侧栏' : '展开章节侧栏'}
            title={sidebarOpen ? '收起章节侧栏' : '展开章节侧栏'}
            onClick={onToggleSidebar}
          >
            <PanelLeft size={18} />
          </button>
          <ModelSwitcher align="down" compact />
        </div>

        <div className="gpt-header-right">
          <button
            className={'gpt-tool-btn' + (sourceOpen ? ' is-active' : '')}
            onClick={onToggleSource}
            title="展开/收起课本原文对照"
          >
            <BookOpen size={15} />
            <span>课本原文</span>
          </button>
          <button
            className="gpt-tool-btn"
            onClick={openInChatGPTWeb}
            title="在 ChatGPT 中打开问题与本章原文节选"
          >
            <ExternalLink size={15} />
            <span>外部讲解</span>
          </button>
          <button
            className="gpt-tool-btn"
            onClick={() => setShowImportWeb(true)}
            title="粘贴并保存外部讲解"
          >
            <ClipboardPaste size={15} />
            <span>回存讲解</span>
          </button>
          {messages.length > 0 && (
            <button
              className="icon-btn"
              disabled={clearing || !!pendingPrompt}
              onClick={clearThread}
              title="清空本章对话（新对话）"
              aria-label="清空本章对话"
            >
              <RotateCcw size={16} />
            </button>
          )}
          <button
            className="icon-btn"
            onClick={onToggleFullscreen}
            title={fullscreen ? '退出全屏 (Esc)' : '全屏阅读'}
            aria-label={fullscreen ? '退出全屏' : '全屏阅读'}
          >
            {fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </button>
        </div>
      </header>

      <ScrollArea className="gpt-feed" ref={feedRef} ariaLabel="本章讲解">
        <div className="gpt-feed-inner">
          <ErrorNotice error={history.error} retry={history.reload} />

          {history.loading && !history.data && <Loading />}
          {isEmpty ? (
            <div className="gpt-hero">
              <h1>
                <MathText text={chapter.title} />
              </h1>
              <p className="gpt-hero-sub">
                《{book.title}》 · {provName}
                {grade ? ` · ${grade}` : ''}
              </p>

              <div className="reader-excerpt">
                <MarkdownMath markdown={chapter.content.slice(0, 720).split('\n', 4).join('\n')} />
                <button className="link text-sm" onClick={onToggleSource}>
                  {sourceOpen ? '收起原文' : '对照完整原文'} <BookOpen size={14} />
                </button>
              </div>
              <div className="gpt-starter-grid">
                {starters.map((card) => (
                  <button
                    key={card.title}
                    className="gpt-starter-card"
                    disabled={!!pendingPrompt}
                    onClick={() => void sendLecture(card.prompt, card.style)}
                  >
                    <strong>{card.title}</strong>
                    <span>{card.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="gpt-messages">
              {messages.map((m, idx) =>
                m.role === 'user' ? (
                  <div key={m.id} className="gpt-turn gpt-turn-user">
                    <div className="gpt-user-bubble">
                      <MathText
                        text={m.content.replace(
                          /「(intuitive|exam_sprint|derivation)」/g,
                          (_, key: LectureStyle) => '「' + styles[key] + '」',
                        )}
                      />
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="gpt-turn gpt-turn-ai">
                    <div className="gpt-ai-avatar" aria-hidden="true">
                      <BookOpenText size={16} />
                    </div>
                    <div className="gpt-ai-body">
                      <div className="gpt-ai-meta">
                        <span className="gpt-ai-name">Orrery 讲师</span>
                        <span className={'gpt-mode-tag ' + m.mode}>{modeLabel(m.mode)}</span>
                      </div>
                      <MarkdownMath markdown={m.content} />
                      <div className="gpt-msg-actions">
                        <button className="gpt-act-btn" onClick={() => void copyMessage(m)}>
                          {copiedId === m.id ? <Check size={14} /> : <Copy size={14} />}
                          {copiedId === m.id ? '已复制' : '复制'}
                        </button>
                        <button
                          className="gpt-act-btn"
                          disabled={savingNoteId === m.id}
                          onClick={() => void saveToNotes(m)}
                        >
                          <BookmarkPlus size={14} />
                          {savingNoteId === m.id ? '保存中…' : '存为笔记'}
                        </button>
                        <button
                          className="gpt-act-btn"
                          disabled={!!pendingPrompt}
                          onClick={() =>
                            void sendLecture('请针对你刚才讲解的核心内容，给我出 1 道本省高考难度的变式检验题并先只给提示。')
                          }
                        >
                          <BookOpenText size={14} />
                          出变式检验题
                        </button>
                      </div>
                      <DynamicSimPlayer
                        subject={book.subject}
                        chapterTitle={chapter.title}
                        problemText={
                          (idx > 0 && messages[idx - 1]?.role === 'user'
                            ? messages[idx - 1].content
                            : chapter.title) +
                          '\n' +
                          chapter.content.slice(0, 600)
                        }
                        explanationMd={m.content}
                        autoStart={autoVisual && idx === messages.length - 1}
                        compactTriggerLabel="动态演示本题过程 & 导出视频"
                      />
                    </div>
                  </div>
                ),
              )}

              {pendingPrompt && (
                <>
                  <div className="gpt-turn gpt-turn-user">
                    <div className="gpt-user-bubble">
                      <MathText text={pendingPrompt} />
                    </div>
                  </div>
                  <div className="gpt-turn gpt-turn-ai">
                    <div className="gpt-ai-avatar is-pulsing" aria-hidden="true">
                      <BookOpenText size={16} />
                    </div>
                    <div className="gpt-ai-body">
                      <div className="gpt-ai-meta">
                        <span className="gpt-ai-name">Orrery 讲师</span>
                        <span className="gpt-mode-tag">
                          {liveMode ? modeLabel(liveMode) : '正在思考与组织板书…'}
                        </span>
                      </div>
                      {streamText ? (
                        <MarkdownMath markdown={streamText} streaming />
                      ) : (
                        <div className="gpt-thinking-dots">
                          <i />
                          <i />
                          <i />
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          <ErrorNotice error={error} />
        </div>
      </ScrollArea>

      <div className="gpt-composer-dock">
        <form
          className="gpt-composer"
          onSubmit={(e) => {
            e.preventDefault()
            if (pendingPrompt) {
              requestRef.current?.abort()
              return
            }
            if (question.trim()) void sendLecture(question.trim())
            else void sendLecture('')
          }}
        >
          <textarea
            aria-label="向 AI 讲师提问"
            rows={2}
            maxLength={2000}
            placeholder={`向 AI 讲师提问《${chapter.title}》的任意概念、公式推导或真题（Enter 发送，Shift+Enter 换行）`}
            disabled={!!pendingPrompt}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!pendingPrompt && question.trim()) void sendLecture(question.trim())
              }
            }}
          />
          <div className="gpt-composer-bar">
            <div className="gpt-style-pills" role="group" aria-label="讲解风格">
              {(Object.entries(styles) as [LectureStyle, string][]).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  disabled={!!pendingPrompt}
                  aria-pressed={style === key}
                  onClick={() => chooseStyle(key)}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                disabled={!!pendingPrompt}
                aria-pressed={autoVisual}
                onClick={() => setAutoVisual((v) => !v)}
                title="开启后每次讲解自动生成本题动态交互动画"
              >
                <Film size={12} className="inline mr-1" />
                自动演示
              </button>
            </div>
            <div className="row shrink-0">
              <button
                type="submit"
                className={'reader-send-btn' + (pendingPrompt ? ' is-stop' : '')}
                aria-label={pendingPrompt ? '停止生成' : '发送消息'}
                title={pendingPrompt ? '停止生成' : question.trim() ? '发送追问 (Enter)' : '开始精讲本章'}
              >
                {pendingPrompt ? <Square size={15} /> : <ArrowUp size={18} />}
              </button>
            </div>
          </div>
        </form>
      </div>

      {showImportWeb && (
        <ImportChatGPTModal
          bookId={book.id}
          chapterIndex={chapter.index}
          chapterTitle={chapter.title}
          defaultQuestion={question}
          onClose={() => setShowImportWeb(false)}
          onSaved={() => {
            setShowImportWeb(false)
            notify('讲解已保存至本章')
            history.reload()
          }}
        />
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
