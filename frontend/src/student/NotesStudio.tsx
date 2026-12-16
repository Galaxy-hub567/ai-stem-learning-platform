import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  BookOpenText,
  Copy,
  Download,
  FileText,
  Globe2,
  Library,
  NotebookPen,
  PenLine,
  Plus,
  Save,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { askCopilot } from '../CopilotDrawer'
import { MarkdownMath } from '../MarkdownMath'
import { ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'
import type {
  NoteAIAssistRequest,
  NoteAIAssistResponse,
  ResourceDetailOut,
  StudyNoteCreate,
  StudyNoteOut,
} from '../types'
import { getOverview } from './curriculum'
import { SubjectFilter, subjects, useInitialSubject } from './Practice'
import Knowledge from './Knowledge'
import './studio.css'

type Subject = NonNullable<StudyNoteCreate['subject']>
const tabs = [
  ['', '精读讲义与我的笔记', NotebookPen],
  ['directory', '权威公开资源库', Globe2],
  ['resources', '本校全部资料', Library],
  ['bank', '全量题库', FileText],
] as const
const blocks = [
  ['H2', '\n## 小节标题\n'],
  ['行内公式', '$x^2$'],
  ['独立公式块', '\n$$\nF=ma\n$$\n'],
  ['化学可逆反应', '\n$$2\\mathrm{SO_2}+\\mathrm{O_2}\\rightleftharpoons 2\\mathrm{SO_3}$$\n'],
  ['对比表格', '\n| 项目 | 方法一 | 方法二 |\n| --- | --- | --- |\n| 适用条件 |  |  |\n'],
  ['易错提示', '\n> **易错提示** 请注意单位和取值范围。\n'],
]
const actions = [
  ['summarize', '提炼速记'],
  ['expand_formulas', '补全公式表'],
  ['make_flashcards', '生成自测闪卡'],
] as const
export default function NotesStudio() {
  const [params, setParams] = useSearchParams()
  const rawTab = params.get('tab') || ''
  const tab = tabs.some(([id]) => id && rawTab === id) ? rawTab : ''
  return (
    <div className="stack pb-12 md:pb-6">
      <nav
        className="studio-tabs !gap-5 !border-b !border-[var(--line,#DFD7C5)]"
        aria-label="资料栏目"
      >
        {tabs.map(([id, title, Icon]) => {
          const isActive = tab === id
          return (
            <button
              key={id}
              type="button"
              aria-pressed={isActive}
              aria-current={isActive ? 'page' : undefined}
              className={
                'relative -mb-px inline-flex items-center gap-2 !py-2.5 text-[13.5px] transition-colors cursor-pointer bg-transparent border-0 border-b-2 focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--indigo)] focus-visible:outline-offset-2 ' +
                (isActive
                  ? '!border-[var(--vermilion,#B84A32)] !text-[var(--ink,#1B1A17)] !font-semibold'
                  : '!border-transparent !text-[var(--muted,#7B7263)] font-medium hover:!text-[var(--ink,#1B1A17)] hover:!border-[var(--line-strong,#C5B9A1)]')
              }
              onClick={() => {
                if (tab !== id) setParams(id ? { tab: id } : {})
              }}
            >
              <Icon
                size={16}
                className={isActive ? 'text-[var(--vermilion,#B84A32)]' : 'opacity-75'}
              />
              <span>{title}</span>
            </button>
          )
        })}
      </nav>
      {tabs.some(([id]) => id && tab === id) ? <Knowledge embedded /> : <Documents />}
    </div>
  )
}

function Documents() {
  const { navigate, notify } = useWorkspace()
  const [params, set] = useSearchParams()
  const initial = useInitialSubject()
  const [subject, filter] = useState(initial)
  const [search, find] = useState('')
  const [busy, wait] = useState(false)
  const [dir, toggle] = useState(false)
  const notes = useLoad(async () => (await api.get<StudyNoteOut[]>('/api/notes')).data, [])
  const overview = useLoad(getOverview, [])
  const chapters = overview.data?.chapters || []
  const noteId = Number(params.get('note'))
  const fallback = chapters.find((c) => c.subject === (initial || 'math')) || chapters[0]
  const bookId = noteId ? 0 : Number(params.get('handbook') || fallback?.handbook_resource_id || 0)
  const chapter = chapters.find((c) => c.handbook_resource_id === bookId)
  const quiz = chapter?.quizzes[0]
  const book = useLoad(
    async () => (bookId ? (await api.get<ResourceDetailOut>('/api/resources/' + bookId)).data : undefined),
    [bookId],
  )
  const doc = book.data
  const note = notes.data?.find((n) => n.id === noteId)
  const filtered = notes.data?.filter(
    (n) =>
      (!subject || subject === n.subject) &&
      [n.title, n.content_md, ...n.tags].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  )
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )
  const current = useRef('')
  current.current = params.toString()
  function open(target: Record<string, string>) {
    set(target)
    toggle(false)
    window.scrollTo(0, 0)
  }
  async function create(copy = false) {
    const from = current.current
    wait(true)
    try {
      const body: StudyNoteCreate =
        copy && doc
          ? {
              title: doc.title,
              content_md: doc.extracted_text || '',
              chapter_id: doc.chapter_id,
              subject: doc.subject as Subject,
              tags: doc.knowledge_tags,
            }
          : { title: '未命名笔记', subject: (subject || chapter?.subject || 'math') as Subject }
      const { data } = await api.post<StudyNoteOut>('/api/notes', body)
      notes.reload()
      if (mounted.current && current.current === from) {
        find('')
        filter('')
        open({ note: String(data.id) })
      }
      notify(copy ? '讲义已复刻到我的笔记' : '已新建笔记')
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="documents">
      <button className="btn directory-toggle" aria-expanded={dir} onClick={() => toggle(!dir)}>
        <Library />
        {dir ? '收起目录' : '打开笔记与讲义目录'}
      </button>
      <aside className={'book-tree ' + (dir ? 'expanded' : '')}>
        <h2 className="row">
          <NotebookPen size={17} />
          我的个人学习笔记
        </h2>
        <button className="btn w-full my-3" disabled={busy} onClick={() => create()}>
          <Plus />
          新建笔记
        </button>
        <input
          type="search"
          className="field w-full mb-2"
          aria-label="筛选笔记"
          placeholder="搜索标题、正文或标签"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        <SubjectFilter value={subject} onChange={filter} />
        <div className="my-3">
          {filtered?.map((n) => (
            <button
              key={n.id}
              className="tree-item"
              aria-pressed={n.id === noteId}
              onClick={() => open({ note: String(n.id) })}
            >
              {n.pinned ? (
                <Star size={15} fill="currentColor" className="text-amber-600" />
              ) : (
                <FileText size={15} />
              )}
              <MathText text={n.title} />
            </button>
          ))}
          {!filtered?.length && !notes.loading && (
            <p className="muted text-xs py-2">
              {notes.data?.length ? '没有匹配的笔记' : '从讲义复刻，或新建一篇笔记。'}
            </p>
          )}
        </div>
        <ErrorNotice error={notes.error} retry={notes.reload} />
        <h2 className="row border-t border-line pt-5 mb-3">
          <BookOpenText size={17} />
          {chapters.length} 章精读讲义与公式手册
        </h2>
        <ErrorNotice error={overview.error} retry={overview.reload} />
        {Object.entries(subjects).map(([s, label]) => (
          <details key={s} open={s === chapter?.subject}>
            <summary>高中{label}</summary>
            {chapters
              .filter((c) => c.subject === s)
              .map((c) => (
                <button
                  className="tree-item"
                  key={c.id}
                  aria-pressed={c.handbook_resource_id === bookId}
                  disabled={!c.handbook_resource_id}
                  onClick={() => open({ handbook: String(c.handbook_resource_id) })}
                >
                  <small>{String(c.chapter_no).padStart(2, '0')}</small>
                  <MathText text={c.title} />
                </button>
              ))}
          </details>
        ))}
        <button className="link text-xs mt-4" onClick={() => navigate('/knowledge?tab=curriculum')}>
          按年级与教材册次浏览
        </button>
      </aside>
      <article className="document">
        {noteId ? (
          note ? (
            <Editor
              key={note.id}
              note={note}
              sync={notes.reload}
              removed={() => {
                if (mounted.current && Number(new URLSearchParams(current.current).get('note')) === noteId)
                  open({})
                notes.reload()
              }}
            />
          ) : notes.loading ? (
            <Loading />
          ) : (
            <ErrorNotice error={notes.error || '笔记不存在或已被删除'} retry={notes.reload} />
          )
        ) : doc ? (
          <>
            <header className="doc-tools row">
              <span className="badge blue">
                {subjects[doc.subject]} · {chapter?.book_name || '讲义'}
              </span>
              <button className="btn" disabled={busy || !doc.extracted_text} onClick={() => create(true)}>
                <Copy />
                复刻到我的笔记
              </button>
              <button className="btn" disabled={!quiz} onClick={() => navigate('/exams/take/' + quiz?.id)}>
                <PenLine />
                关联章节测验
              </button>
              <button
                className="link"
                onClick={() =>
                  askCopilot(
                    '请结合讲义《' +
                      doc.title +
                      '》提炼考点并给出例题。\n' +
                      doc.extracted_text?.slice(0, 2000),
                    doc.subject as Subject,
                  )
                }
              >
                <Sparkles size={15} />问 AI 助教
              </button>
            </header>
            <MarkdownMath className="handbook" markdown={doc.extracted_text || doc.text_preview} />
          </>
        ) : book.loading || overview.loading ? (
          <Loading />
        ) : (
          <ErrorNotice
            error={book.error || overview.error || '未找到该讲义'}
            retry={bookId ? book.reload : overview.reload}
          />
        )}
      </article>
    </div>
  )
}

function Editor({ note, sync, removed }: { note: StudyNoteOut; sync: () => void; removed: () => void }) {
  const { notify } = useWorkspace()
  const key = 'zhixu.note.' + note.user_id + '.' + note.id
  const initial = {
    title: note.title,
    subject: note.subject as Subject,
    tags: note.tags.join('，'),
    pinned: note.pinned,
    content_md: note.content_md,
  }
  const [draft, set] = useState<typeof initial>(() => {
    try {
      const local = JSON.parse(sessionStorage.getItem(key) || 'null')
      if (
        local?.updated_at === note.updated_at &&
        typeof local.draft?.content_md === 'string' &&
        typeof local.draft?.title === 'string' &&
        typeof local.draft?.tags === 'string'
      )
        return local.draft
    } catch {
      /* server copy remains available */
    }
    return initial
  })
  const [saved, mark] = useState(JSON.stringify(initial))
  const [updated, stamp] = useState(note.updated_at)
  const dirty = JSON.stringify(draft) !== saved
  const [editing, edit] = useState(false)
  const [busy, wait] = useState('')
  const [error, fail] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    try {
      if (dirty) sessionStorage.setItem(key, JSON.stringify({ draft, updated_at: updated }))
      else sessionStorage.removeItem(key)
    } catch {
      if (dirty) fail('本地草稿空间不足，请及时保存或导出。')
    }
  }, [draft, dirty, updated, key])
  const { title, subject, content_md, pinned, tags } = draft
  function insert(value: string) {
    const el = editor.current
    const start = el?.selectionStart ?? content_md.length
    const end = el?.selectionEnd ?? start
    if (content_md.length - (end - start) + value.length > 100000) {
      fail('笔记已达到 100,000 字上限。')
      return
    }
    set({ ...draft, content_md: content_md.slice(0, start) + value + content_md.slice(end) })
    requestAnimationFrame(() => {
      editor.current?.focus({ preventScroll: true })
      editor.current?.setSelectionRange(start + value.length, start + value.length)
    })
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob(['# ' + title + '\n\n' + content_md], { type: 'text/markdown;charset=utf-8' }),
    )
    const a = Object.assign(document.createElement('a'), {
      href: url,
      download: (title || '学习笔记') + '.md',
    })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
  async function perform(action: 'save' | 'delete' | NonNullable<NoteAIAssistRequest['action']>) {
    if (busy || (action === 'delete' && !confirm('删除这篇笔记？此操作无法撤销。'))) return
    wait(action)
    fail('')
    try {
      if (action === 'delete') {
        await api.delete('/api/notes/' + note.id)
        try {
          sessionStorage.removeItem(key)
        } catch {
          /* storage may be disabled */
        }
        removed()
        return
      }
      if (action === 'save') {
        const body: StudyNoteCreate = {
          ...draft,
          title: title.trim(),
          chapter_id: subject === note.subject ? note.chapter_id : null,
          tags: tags
            .split(/[,，]/)
            .map((t) => t.trim())
            .filter(Boolean),
        }
        const { data } = await api.put<StudyNoteOut>('/api/notes/' + note.id, body)
        const next = { ...draft, title: data.title, tags: data.tags.join('，') }
        set(next)
        mark(JSON.stringify(next))
        stamp(data.updated_at)
        edit(false)
        sync()
        return
      }
      const body: NoteAIAssistRequest = { title, subject, content_md, action }
      const { data } = await api.post<NoteAIAssistResponse>('/api/notes/ai-assist', body)
      if (content_md.length + data.result_md.length + 2 > 100000) {
        fail('追加后会超过 100,000 字，请缩短笔记。')
        return
      }
      set((d) => ({ ...d, content_md: d.content_md + '\n\n' + data.result_md }))
      notify((data.mode === 'demo_engine' ? '演示引擎' : '实时大模型') + '已将内容追加到文末')
      requestAnimationFrame(() => {
        if (editor.current) editor.current.scrollTop = editor.current.scrollHeight
      })
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait('')
    }
  }
  return (
    <>
      <header className="doc-tools row">
        <small role="status" className="muted">
          {busy ? '处理中…' : dirty ? '草稿未保存' : '已保存'}
        </small>
        <button className="btn" disabled={!!busy} onClick={() => edit(!editing)}>
          <PenLine />
          {editing ? '返回精读' : '编辑原文'}
        </button>
        {(editing || dirty) && (
          <button
            className="btn primary"
            disabled={!!busy || !dirty || !title.trim()}
            onClick={() => perform('save')}
          >
            <Save />
            保存
          </button>
        )}
        <button className="btn" onClick={download}>
          <Download />
          导出 .md
        </button>
        <button
          className="icon-btn"
          disabled={!!busy}
          aria-label="删除笔记"
          onClick={() => perform('delete')}
        >
          <Trash2 />
        </button>
      </header>
      <ErrorNotice error={error} />
      {!editing ? (
        <div className="handbook">
          <h1 className="note-title">
            <MathText text={title} />
          </h1>
          <div className="row muted my-4">
            <span>{subjects[subject]}</span>
            <MathText text={tags} />
            <button
              className="link"
              onClick={() => askCopilot('请检查笔记的推导和易错点。\n' + content_md.slice(0, 2300), subject)}
            >
              <Sparkles size={15} />问 AI 助教
            </button>
          </div>
          <MarkdownMath markdown={content_md || '点击「编辑原文」开始写笔记。'} />
        </div>
      ) : (
        <fieldset disabled={!!busy} className="note-edit stack">
          <input
            className="note-title"
            aria-label="笔记标题"
            placeholder="未命名笔记"
            maxLength={200}
            value={title}
            onChange={(e) => set({ ...draft, title: e.target.value })}
          />
          <div className="row">
            <SubjectFilter
              all={false}
              value={subject}
              onChange={(s) => set({ ...draft, subject: s as Subject })}
            />
            <input
              className="field flex-1"
              aria-label="标签"
              placeholder="标签，用逗号分隔"
              value={tags}
              onChange={(e) => set({ ...draft, tags: e.target.value })}
            />
            <button
              className="icon-btn"
              title="置顶笔记"
              aria-label="置顶笔记"
              aria-pressed={pinned}
              onClick={() => set({ ...draft, pinned: !pinned })}
            >
              <Star fill={pinned ? 'currentColor' : 'none'} />
            </button>
          </div>
          <div className="row justify-between">
            <strong>Markdown / LaTeX 源码编辑</strong>
            <button
              className="link text-xs"
              onClick={() =>
                askCopilot(
                  '请帮我检查笔记《' + title + '》的推导和易错点。\n' + content_md.slice(0, 2300),
                  subject,
                )
              }
            >
              <Sparkles size={15} />问 AI 助教
            </button>
          </div>
          <div className="row !gap-1.5">
            {blocks.map(([label, value]) => (
              <button key={label} className="chip" onClick={() => insert(value)}>
                {label}
              </button>
            ))}
          </div>
          <div className="row ai-notes">
            <strong className="row text-brand">
              <Sparkles size={15} />
              AI 笔记助手
            </strong>
            {actions.map(([id, label]) => (
              <button
                key={id}
                disabled={content_md.trim().length < 5 || content_md.length > 50000}
                className="link text-xs"
                onClick={() => perform(id)}
              >
                {label}
              </button>
            ))}
            <small className="muted">正文 5 至 50,000 字可用</small>
          </div>
          <div className="editor-grid">
            <textarea
              placeholder="从一道错题、一条公式开始…"
              ref={editor}
              aria-label="笔记正文"
              maxLength={100000}
              value={content_md}
              onChange={(e) => set({ ...draft, content_md: e.target.value })}
            />
            <h2>排版预览</h2>
            <MarkdownMath markdown={content_md} />
          </div>
        </fieldset>
      )}
    </>
  )
}
