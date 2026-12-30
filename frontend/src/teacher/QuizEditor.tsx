import { useEffect, useRef, useState } from 'react'
import { FolioFigure } from '../design/FolioFigure'
import { useBlocker } from 'react-router-dom'
import { ArrowLeft, Eye, Pencil, Plus, Save, Send, Trash2, Undo2, X } from 'lucide-react'
import { api, errorMessage, getActiveBaseUrl } from '../api'
import {
  confirmAction,
  NumberTicker,
  SegmentedControl,
  SelectField,
  TactileButton,
} from '../design'
import { stripOptionPrefix } from '../option'
import { Empty, ErrorNotice, Loading, MathText, useLoad, useWorkspace } from '../ui'
import type { QuizDetailOut, QuizSummaryOut, QuestionCreate, QuestionTeacherOut, RubricStepSchema } from '../types'
import { Difficulty, Field, levels, Provinces, Status, Subjects, useAction } from './shared'

type Question = Omit<QuestionTeacherOut, 'rubric'> & { rubric: RubricStepSchema[] }
type Quiz = Omit<QuizDetailOut, 'questions'> & { questions: Question[] }
type Props = { id: number; close: () => void }

const QUESTION_TYPE_OPTIONS = [
  { value: 'mcq', label: '选择题', hint: '四选一客观题，系统自动判分' },
  { value: 'short', label: '简答题', hint: '支持采分点 rubric 与人工复核' },
] as const

const CHOICE_OPTIONS = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'D', label: 'D' },
] as const

function Preview({ question: q, hideAnswers = false }: { question: Required<QuestionCreate> | Question; hideAnswers?: boolean }) {
  return (
    <div className="space-y-4 min-w-0">
      <div className="stem">
        <MathText text={q.stem || '填写题干后可在这里实时预览公式与排版效果。'} />
      </div>
      {q.q_type === 'mcq' && (
        <div className="tw-mcq-grid">
          {q.options.map((text, i) => {
            const letter = 'ABCD'[i] ?? String(i + 1)
            const isAnswer = !hideAnswers && letter === q.answer
            return (
              <div
                key={i}
                className={'tw-mcq-opt' + (isAnswer ? ' tw-mcq-opt--correct' : '')}
              >
                <strong
                  className="font-mono text-caption mt-0.5 shrink-0"
                  style={{ color: isAnswer ? 'var(--emerald)' : 'var(--muted)' }}
                >
                  {letter}.
                </strong>
                <div className="min-w-0 flex-1">
                  <MathText text={stripOptionPrefix(text, letter) || '—'} />
                </div>
              </div>
            )
          })}
        </div>
      )}
      {!hideAnswers && <div className="leading-7 text-[13.5px]">
        <strong className="mr-3 text-[var(--emerald)]">参考答案</strong>
        <MathText text={q.answer || '—'} />
      </div>}
      {!hideAnswers && q.q_type === 'short' && !!q.rubric.length && (
        <div className="teacher-inset space-y-2">
          <div className="text-caption font-semibold muted">评分采分点</div>
          {q.rubric.map((s, i) => (
            <div key={i} className="flex justify-between items-start gap-4 text-[13px]">
              <span className="min-w-0 flex-1">
                <span className="font-mono text-caption muted mr-2">{i + 1}.</span>
                <MathText text={s.step || '—'} />
              </span>
              <span className="font-mono text-caption font-semibold text-[var(--emerald)] shrink-0">
                {s.points} 分
              </span>
            </div>
          ))}
        </div>
      )}
      {!hideAnswers && q.explanation && (
        <div className="text-[13.5px] leading-7 text-[var(--ink-2)]">
          <strong className="mr-3 text-[var(--ink)]">解析</strong>
          <MathText text={q.explanation} />
        </div>
      )}
    </div>
  )
}

function questionDraft(item?: Question) {
  return {
    type: (item?.q_type === 'short' ? 'short' : 'mcq') as 'short' | 'mcq',
    stem: item?.stem ?? '',
    options: Array.from('ABCD', (_, i) => item?.options[i] ?? ''),
    choice: item?.q_type === 'mcq' ? item.answer : 'A',
    response: item?.q_type === 'short' ? item.answer : '',
    explanation: item?.explanation ?? '',
    knowledge: item?.knowledge_point ?? '综合',
    difficulty: item?.difficulty ?? 2,
    points: String(item?.max_score ?? 5),
    rubric: (item?.rubric ?? []).map(s => ({ step: s.step, points: String(s.points) })),
  }
}

type QuestionDraft = ReturnType<typeof questionDraft>
type Draft = {
  title: string
  subject: string
  province: string
  editing?: number | 'new'
  fields?: QuestionDraft
}

function readDraft(key: string, quiz: Quiz): Draft | undefined {
  try {
    const saved: Draft | null = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (!saved || typeof saved.title !== 'string' || !saved.subject || !saved.province) return
    if (typeof saved.editing === 'number' && !quiz.questions.some(q => q.id === saved.editing)) {
      return { title: saved.title, subject: saved.subject, province: saved.province }
    }
    return saved
  } catch {
    return undefined
  }
}

interface EditProps {
  published: boolean
  draft?: QuestionDraft
  change: (draft: QuestionDraft) => void
  quizId: number
  item?: Question
  finish: (q: Question) => void
  cancel: () => void
}

function EditQuestion({ quizId, item, finish, cancel, draft, change, published }: EditProps) {
  const fields = draft ?? questionDraft(item)
  const { type, stem, options, choice, response, explanation, knowledge, difficulty, points, rubric } = fields
  function field<K extends keyof QuestionDraft>(name: K) {
    return (value: QuestionDraft[K]) => change({ ...fields, [name]: value })
  }
  const { busy, error, run } = useAction()

  const question: Required<QuestionCreate> = {
    q_type: type,
    stem: stem.trim(),
    options: type === 'mcq' ? options.map((v) => v.trim()) : [],
    answer: type === 'mcq' ? choice : response.trim(),
    explanation: explanation.trim(),
    knowledge_point: knowledge.trim(),
    difficulty,
    max_score: Number(points),
    rubric:
      type === 'short' ? rubric.map((r) => ({ step: r.step.trim(), points: Number(r.points) })) : [],
  }

  const sum = Number(question.rubric.reduce((n, s) => n + s.points, 0).toFixed(3))

  async function save() {
    if (question.stem.length < 4 || !question.answer || !question.knowledge_point)
      throw new Error('请填写完整题干、参考答案和知识点。')
    if (type === 'mcq' && (question.options.some((o) => !o) || new Set(question.options).size !== 4))
      throw new Error('请填写四个不同的选项。')
    if (question.rubric.some((s) => !s.step)) throw new Error('请填写每个评分步骤的内容。')
    const path = '/api/quizzes/' + quizId + '/questions'
    const { data } = item
      ? await api.put<Question>(path + '/' + item.id, question)
      : await api.post<Question>(path, question)
    finish(data)
  }

  return (
    <form
      className="teacher-form"
      onSubmit={(e) => {
        e.preventDefault()
        void run(save)
      }}
    >
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-[1fr_2fr_1fr_1fr]">
        <Field label="题型" as="div">
          <SelectField
            ariaLabel="题型"
            disabled={busy}
            value={type}
            onChange={(val) => field('type')(val === 'short' ? 'short' : 'mcq')}
            options={QUESTION_TYPE_OPTIONS}
          />
        </Field>
        <Field label="知识点">
          <input
            required
            maxLength={128}
            disabled={busy}
            className="field"
            value={knowledge}
            onChange={(e) => field('knowledge')(e.target.value)}
          />
        </Field>
        <Field label="难度" as="div">
          <Difficulty disabled={busy} value={difficulty} change={field('difficulty')} />
        </Field>
        <Field label="分值">
          <input
            required
            disabled={busy}
            className="field font-mono"
            type="number"
            min={0.1}
            step={0.1}
            value={points}
            onChange={(e) => field('points')(e.target.value)}
          />
        </Field>
      </div>

      <Field label="题干">
        <textarea
          autoFocus
          required
          minLength={4}
          rows={3}
          disabled={busy}
          className="field"
          value={stem}
          onChange={(e) => field('stem')(e.target.value)}
          placeholder="输入题干，支持行内 $...$ 与独立 $$...$$ LaTeX 公式。"
        />
      </Field>

      {type === 'mcq' ? (
        <>
          <div className="grid sm:grid-cols-2 gap-3">
            {options.map((s, i) => (
              <Field label={'选项 ' + 'ABCD'[i]} key={i}>
                <input
                  className="field"
                  required
                  disabled={busy}
                  value={s}
                  onChange={(e) =>
                    field('options')(options.map((t, index) => (index === i ? e.target.value : t)))
                  }
                />
              </Field>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="teacher-field__label">正确答案</span>
            <SegmentedControl
              size="sm"
              tone="indigo"
              ariaLabel="正确答案"
              value={choice}
              onChange={field('choice')}
              options={CHOICE_OPTIONS}
            />
          </div>
        </>
      ) : (
        <>
          <Field label="参考答案">
            <textarea
              required
              disabled={busy}
              className="field"
              rows={3}
              value={response}
              onChange={(e) => field('response')(e.target.value)}
            />
          </Field>
          <div className="flex items-center justify-between gap-2">
            <span className="teacher-field__label">评分采分步骤</span>
            <TactileButton
              variant="ghost"
              size="xs"
              disabled={busy}
              iconLeft={<Plus size={14} />}
              onClick={() => {
                const remaining = Math.max(0.5, Number((+points - sum).toFixed(1)))
                field('rubric')([...rubric, { step: '', points: String(remaining) }])
              }}
            >
              添加步骤
            </TactileButton>
          </div>
          {rubric.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_84px_34px] items-center gap-2">
              <input
                className="field"
                required
                disabled={busy}
                maxLength={300}
                placeholder={'第 ' + (i + 1) + ' 步采分要点'}
                aria-label={'第 ' + (i + 1) + ' 步评分标准'}
                value={r.step}
                onChange={(e) =>
                  field('rubric')(rubric.map((s, j) => (i === j ? { ...s, step: e.target.value } : s)))
                }
              />
              <input
                className="field font-mono"
                required
                disabled={busy}
                type="number"
                min={0.1}
                step={0.1}
                aria-label={'第 ' + (i + 1) + ' 步分值'}
                value={r.points}
                onChange={(e) =>
                  field('rubric')(rubric.map((s, j) => (i === j ? { ...s, points: e.target.value } : s)))
                }
              />
              <TactileButton
                variant="ghost"
                size="xs"
                disabled={busy}
                aria-label="移除步骤"
                title="移除步骤"
                onClick={() => field('rubric')(rubric.filter((_, j) => i !== j))}
              >
                <X size={15} />
              </TactileButton>
            </div>
          ))}
          {!!rubric.length && (
            <p
              className="text-caption font-mono"
              style={{ color: sum !== +points ? 'var(--crimson)' : 'var(--emerald)' }}
            >
              采分步骤合计 {sum} 分
              {sum !== +points ? `（与本题满分 ${points} 分不一致，请核对）` : ' · 与满分一致'}
            </p>
          )}
        </>
      )}

      <Field label="试题解析（可选）">
        <textarea
          className="field"
          disabled={busy}
          rows={3}
          value={explanation}
          onChange={(e) => field('explanation')(e.target.value)}
          placeholder="说明解题过程、推导关键与易错点"
        />
      </Field>

      <div className="teacher-inset">
        <div className="text-caption muted mb-3 flex items-center gap-1.5 font-medium">
          <Eye size={14} />
          实时 LaTeX 排版预览
        </div>
        <Preview question={question} />
      </div>

      {error && <ErrorNotice error={error} />}

      {published && <p className="tw-callout tw-callout--brass">保存后，正在作答的学生将无法提交旧卷，需打开新版重新作答。</p>}
      <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
        <TactileButton variant="ghost" size="sm" onClick={cancel} disabled={busy}>
          取消
        </TactileButton>
        <TactileButton type="submit" variant="primary" size="sm" loading={busy} iconLeft={<Save size={14} />}>
          {busy ? '保存中…' : '保存题目'}
        </TactileButton>
      </div>
    </form>
  )
}

function Editor({ quiz, close }: { quiz: Quiz; close: () => void }) {
  const { notify, user } = useWorkspace()
  const draftKey = JSON.stringify(['orrery.quiz.v1', getActiveBaseUrl(), user.id, quiz.id])
  const [saved] = useState(() => readDraft(draftKey, quiz))
  const [fields, setFields] = useState(saved?.fields)
  const [storageError, setStorageError] = useState(false)
  const [meta, setMeta] = useState<QuizSummaryOut>(quiz)
  const [title, setTitle] = useState(saved?.title ?? quiz.title)
  const [subject, setSubject] = useState(saved?.subject ?? quiz.subject)
  const [province, setProvince] = useState(saved?.province ?? quiz.province_code)
  const [questions, setQuestions] = useState(quiz.questions)
  const [hideAnswers, setHideAnswers] = useState(false)
  const [editing, setEditing] = useState<number | 'new' | undefined>(saved?.editing)
  useEffect(() => {
    if (editing === 'new') document.getElementById('tw-new-question')?.scrollIntoView({ block: 'start' })
  }, [editing])
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const { busy, error, run } = useAction()

  const published = meta.status === 'published'
  const dirty = title !== meta.title || subject !== meta.subject || province !== meta.province_code
  const total = Number(questions.reduce((n, q) => n + q.max_score, 0).toFixed(3))

  const hasDraft = dirty || Boolean(fields)
  // Cover in-app navigation (including popstate), and keep a tab-local copy for reloads.
  const blocker = useBlocker(hasDraft)
  const confirming = useRef(false)
  function clearDraft() {
    try { sessionStorage.removeItem(draftKey) } catch { /* storage may be unavailable */ }
  }
  useEffect(() => {
    if (!hasDraft) {
      clearDraft()
      return
    }
    try {
      const draft: Draft = { title, subject, province, editing, fields }
      sessionStorage.setItem(draftKey, JSON.stringify(draft))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasDraft, draftKey, title, subject, province, editing, fields])
  useEffect(() => {
    if (blocker.state !== 'blocked' || confirming.current) return
    confirming.current = true
    void confirmAction({
      title: '放弃未保存的改动并离开？',
      description: '本卷尚未保存的试卷信息和题目会被清除。已经保存的题目不受影响。',
      confirmLabel: '放弃并离开',
      cancelLabel: '继续编辑',
      tone: 'danger',
    }).then(leave => {
      confirming.current = false
      if (leave) {
        clearDraft()
        blocker.proceed()
      } else blocker.reset()
    })
  }, [blocker])
  async function cancelQuestion() {
    if (fields && !(await confirmAction({
      title: '放弃本题的改动？', description: '试卷信息和其他题目会保留。',
      confirmLabel: '放弃本题', cancelLabel: '继续编辑', tone: 'danger',
    }))) return
    setFields(undefined)
    setEditing(undefined)
  }

  async function update(toggle: boolean) {
    if (!title.trim()) throw new Error('请填写试卷标题。')
    const status = toggle ? (published ? 'draft' : 'published') : meta.status
    const { data } = await api.put<QuizSummaryOut>('/api/quizzes/' + quiz.id, {
      title: title.trim(),
      subject,
      province_code: province,
      ...(toggle ? { status } : {}),
    })
    setMeta(data)
    setTitle(data.title)
    notify(toggle ? (published ? '已撤回至草稿' : '试卷已发布') : '试卷信息已保存')
  }

  function finish(next: Question) {
    setQuestions((old) =>
      editing === 'new' ? [...old, next] : old.map((q) => (q.id === next.id ? next : q)),
    )
    setFields(undefined)
    setEditing(undefined)
    notify('题目已保存')
  }

  async function handleDeleteQuestion(q: Question, idx: number) {
    const isLastPublishedQuestion = published && questions.length === 1
    const ok = await confirmAction({
      title: `删除第 ${idx + 1} 题？`,
      description: (
        <div className="space-y-2">
          <p>删除会永久清除本题的学生作答和错题本记录，并重新计算已有答卷的得分和满分。此操作无法撤销。</p>
          {published && <p>{isLastPublishedQuestion
            ? '这是最后一道题。删除后试卷将自动撤回，正在作答的学生将无法交卷。'
            : '正在作答的学生将无法提交旧卷，需打开新版重新作答。'}</p>}
          {published && <p>如果只想停止开放，请取消删除，改用「撤回草稿」。</p>}
        </div>
      ),
      confirmLabel: '确认删除',
      cancelLabel: '取消',
      tone: 'danger',
      icon: <Trash2 size={17} strokeWidth={1.9} />,
    })
    if (!ok) return
    setDeletingId(q.id)
    try {
      const { data } = await api.delete<{
        deleted?: boolean
        question_id?: number
        quiz_status?: QuizSummaryOut['status']
      }>('/api/quizzes/' + quiz.id + '/questions/' + q.id)
      const nextQuestions = questions.filter((item) => item.id !== q.id)
      setQuestions(nextQuestions)
      const nextStatus: QuizSummaryOut['status'] =
        data?.quiz_status ?? (nextQuestions.length === 0 && published ? 'draft' : meta.status)
      setMeta((prev) => ({
        ...prev,
        status: nextStatus,
        question_count: nextQuestions.length,
      }))
      notify(
        published && nextStatus === 'draft'
          ? '题目已删除，试卷已因无剩余题目自动撤回至草稿'
          : '题目已删除',
      )
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setDeletingId(null)
    }
  }

  const colliding = editing !== undefined || busy || deletingId !== null

  return (
    <div className="tw-page tw-folio tw-editor">
      {hasDraft && <p role="status" className="tw-callout text-sm">
        {storageError ? '浏览器无法暂存草稿，请在离开前保存。' :
          (saved ? '已恢复本标签页的草稿。请检查并保存。' : '改动暂存在本标签页，请在关闭前保存。')}
      </p>}
      <header className="tw-masthead">
        <FolioFigure instrument="quill" />
        <div className="tw-masthead__copy">
          <div className="tw-masthead__kicker">
            <span className="orrery-section-num">试卷编校</span>
            <Status status={meta.status} />
          </div>
          <h1 className="tw-masthead__title">
            <MathText text={meta.title || '未命名试卷'} />
          </h1>
          <p className="tw-masthead__desc orrery-tabular">
            共 <NumberTicker value={questions.length} /> 道题 · 卷面总分{' '}
            <NumberTicker value={total} /> 分
            {published ? ' · 已开放作答' : ' · 草稿状态下可自由增删校订'}
          </p>
        </div>
        <div className="tw-masthead__actions">
          <TactileButton
            variant="outline"
            size="sm"
            disabled={busy}
            iconLeft={<ArrowLeft size={14} />}
            onClick={close}
          >
            返回工坊
          </TactileButton>
          <TactileButton
            variant={published ? 'outline' : 'primary'}
            size="sm"
            disabled={colliding || (!published && !questions.length)}
            iconLeft={published ? <Undo2 size={14} /> : <Send size={14} />}
            onClick={() => void run(() => update(true))}
          >
            {published ? '撤回草稿' : '发布试卷'}
          </TactileButton>
        </div>
      </header>

      {published && (
        <p className="tw-callout tw-callout--brass">
          保存改动会立即更新试卷，正在作答的学生需打开新版重新作答。撤回后学生将无法交卷。
        </p>
      )}

      {/* Metadata Panel */}
      <section className="tw-panel">
        <div className="tw-panel__header">
          <div className="tw-section-head__title-row">
            <h2 className="tw-section-head__title">试卷信息</h2>
          </div>
          <TactileButton
            variant={dirty ? 'primary' : 'outline'}
            size="xs"
            disabled={busy || !dirty}
            loading={busy}
            iconLeft={<Save size={13} />}
            onClick={() => void run(() => update(false))}
          >
            保存试卷信息
          </TactileButton>
        </div>
        <div className="tw-panel__body space-y-3">
          <div className="grid gap-3 grid-cols-1 md:grid-cols-[2fr_1fr_1fr]">
            <Field label="标题">
              <input
                className="field"
                maxLength={200}
                disabled={busy}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="学科" as="div">
              <Subjects disabled={busy} value={subject} change={setSubject} />
            </Field>
            <Field label="考区" as="div">
              <Provinces disabled={busy} value={province} change={setProvince} />
            </Field>
          </div>
          {error && <ErrorNotice error={error} />}
        </div>
      </section>

      {/* Questions List */}
      <div className="space-y-3">
        <div className="tw-section-head">
          <div className="tw-section-head__title-row">
            <h2 className="tw-section-head__title">试题明细</h2>
            <span className="text-caption muted orrery-tabular">({questions.length})</span>
          </div>
          {questions.length > 0 && <button className="tw-text-link" type="button"
            aria-pressed={hideAnswers} disabled={colliding} onClick={() => setHideAnswers(!hideAnswers)}>
            {hideAnswers ? '显示答案与解析' : '隐藏答案与解析'}
          </button>}
          {questions.length > 0 && editing !== 'new' && (
            <TactileButton
              variant="outline"
              size="xs"
              disabled={colliding}
              iconLeft={<Plus size={14} />}
              onClick={() => setEditing('new')}
            >
              新增题目
            </TactileButton>
          )}
        </div>

        {questions.length > 1 && <nav aria-label="试卷题号索引" className="tw-folio-index" id="tw-question-index" tabIndex={-1}>
          {questions.map((q, i) => <button type="button" key={q.id}
            aria-label={`跳至第 ${i + 1} 题，${q.knowledge_point}，${q.max_score} 分`}
            title={q.knowledge_point} data-editing={editing === q.id}
            onClick={() => {
              const el = document.getElementById('tw-question-' + q.id)
              el?.focus({ preventScroll: true })
              el?.scrollIntoView({ block: 'start' })
            }}>{String(i + 1).padStart(2, '0')}</button>)}
        </nav>}
        {questions.map((q, i) => (
          <article key={q.id} className="tw-question-card" id={'tw-question-' + q.id} tabIndex={-1}>
            <div className="tw-question-card__head">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="tw-question-card__index">
                  #{String(i + 1).padStart(2, '0')}
                </span>
                <span className="badge">{q.q_type === 'mcq' ? '选择题' : '简答题'}</span>
                <span className="text-caption muted">
                  <MathText text={q.knowledge_point} /> · {levels[q.difficulty - 1] ?? '中档'} ·{' '}
                  <strong className="font-mono text-[var(--ink)]">{q.max_score} 分</strong>
                </span>
              </div>
              {editing !== q.id && (
                <div className="teacher-actions">
                  {questions.length > 1 && <button type="button" className="tw-text-link"
                    onClick={() => document.getElementById('tw-question-index')?.focus()}>题号索引 ↑</button>}
                  <TactileButton
                    variant="ghost"
                    size="xs"
                    disabled={colliding || hideAnswers}
                    iconLeft={<Pencil size={13} />}
                    title={hideAnswers ? '显示答案与解析后可编辑' : '编辑题目'}
                    onClick={() => setEditing(q.id)}
                  >
                    编辑
                  </TactileButton>
                  <TactileButton
                    variant="ghost"
                    size="xs"
                    disabled={colliding}
                    loading={deletingId === q.id}
                    title="删除题目"
                    aria-label="删除题目"
                    onClick={() => void handleDeleteQuestion(q, i)}
                  >
                    <Trash2 size={14} />
                  </TactileButton>
                </div>
              )}
            </div>
            <div className="tw-question-card__body">
              {editing === q.id ? (
                <EditQuestion
                  item={q}
                  published={published}
                  quizId={quiz.id}
                  finish={finish}
                  draft={fields} change={setFields} cancel={() => void cancelQuestion()}
                />
              ) : (
                <Preview question={q} hideAnswers={hideAnswers} />
              )}
            </div>
          </article>
        ))}

        {editing === 'new' ? (
          <section className="tw-question-card" id="tw-new-question">
            <div className="tw-question-card__head">
              <div className="flex items-center gap-2">
                <span className="tw-question-card__index">
                  #{String(questions.length + 1).padStart(2, '0')}
                </span>
                <strong className="text-sm font-serif">新增题目</strong>
              </div>
            </div>
            <div className="tw-question-card__body">
              <EditQuestion
                published={published}
                quizId={quiz.id}
                finish={finish}
                draft={fields} change={setFields} cancel={() => void cancelQuestion()}
              />
            </div>
          </section>
        ) : (
          <div className="tw-panel tw-panel--padded text-center">
            {!questions.length && (
              <Empty title="试卷尚无题目" description="添加第一道试题并保存后，即可一键发布给学生端作答。" />
            )}
            <TactileButton
              variant="outline"
              size="sm"
              disabled={colliding}
              iconLeft={<Plus size={15} />}
              onClick={() => setEditing('new')}
            >
              新增题目
            </TactileButton>
          </div>
        )}
      </div>
    </div>
  )
}

export default function QuizEditor({ id, close }: Props) {
  const { data, error, loading, reload } = useLoad(
    async () => (await api.get<Quiz>('/api/quizzes/' + id)).data,
    [id],
  )
  return loading && !data ? (
    <Loading />
  ) : error ? (
    <div className="tw-page">
      <div>
        <TactileButton variant="outline" size="sm" iconLeft={<ArrowLeft size={14} />} onClick={close}>
          返回工坊
        </TactileButton>
      </div>
      <ErrorNotice error={error} retry={reload} />
    </div>
  ) : (
    data && <Editor quiz={data} close={close} />
  )
}
