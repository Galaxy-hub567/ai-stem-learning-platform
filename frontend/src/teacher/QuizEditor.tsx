import { useState } from 'react'
import { ArrowLeft, Eye, Pencil, Plus, Save, Send, Trash2, Undo2, X } from 'lucide-react'
import { api } from '../api'
import { stripOptionPrefix } from '../option'
import { Empty, ErrorNotice, Loading, MathText, PageTitle, useLoad, useWorkspace } from '../ui'
import type { QuizSummaryOut, QuestionCreate, QuestionTeacherOut, RubricStepSchema } from '../types'
import { ConfirmDelete, Difficulty, Field, levels, Provinces, Status, Subjects, useAction } from './shared'

type Question = Omit<QuestionTeacherOut, 'rubric'> & { rubric: RubricStepSchema[] }
type Quiz = QuizSummaryOut & { questions: Question[] }
type Props = { id: number; close: () => void }

function Preview({
  question: q,
  live = false,
}: {
  question: Required<QuestionCreate> | Question
  live?: boolean
}) {
  return (
    <div className="space-y-4 min-w-0">
      <div className="stem">
        <MathText showRawError={live} text={q.stem || '填写题干后可在这里预览。'} />
      </div>
      {q.q_type === 'mcq' && (
        <div className="grid sm:grid-cols-2 gap-x-5 gap-y-3">
          {q.options.map((text, i) => (
            <div key={i} className="flex items-start gap-3 min-w-0">
              <strong style={{ color: 'ABCD'[i] === q.answer ? 'var(--teal)' : 'var(--muted)' }}>
                {'ABCD'[i]}.
              </strong>
              <div className="min-w-0">
                <MathText showRawError={live} text={stripOptionPrefix(text, 'ABCD'[i]) || '—'} />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="leading-7">
        <strong className="mr-3 text-[var(--teal)]">参考答案</strong>
        <MathText showRawError={live} text={q.answer || '—'} />
      </div>
      {q.q_type === 'short' && !!q.rubric.length && (
        <div>
          <strong>评分标准</strong>
          {q.rubric.map((s, i) => (
            <div key={i} className="flex justify-between items-start mt-2 gap-4">
              <MathText showRawError={live} text={s.step || '—'} />
              <span className="muted shrink-0">{s.points} 分</span>
            </div>
          ))}
        </div>
      )}
      {q.explanation && (
        <div className="text-sm leading-7">
          <strong className="mr-3">解析</strong>
          <MathText showRawError={live} text={q.explanation} />
        </div>
      )}
    </div>
  )
}

interface EditProps {
  quizId: number
  item?: Question
  finish: (q: Question) => void
  cancel: () => void
}
function EditQuestion({ quizId, item, finish, cancel }: EditProps) {
  const [type, setType] = useState<'mcq' | 'short'>(item?.q_type === 'short' ? 'short' : 'mcq')
  const [stem, setStem] = useState(item?.stem ?? '')
  const [options, setOptions] = useState(Array.from('ABCD', (_, i) => item?.options[i] ?? ''))
  const [choice, setChoice] = useState(item?.q_type === 'mcq' ? item.answer : 'A')
  const [response, setResponse] = useState(item?.q_type === 'short' ? item.answer : '')
  const [explanation, setExplanation] = useState(item?.explanation ?? '')
  const [knowledge, setKnowledge] = useState(item?.knowledge_point ?? '综合')
  const [difficulty, setDifficulty] = useState(item?.difficulty ?? 2)
  const [points, setPoints] = useState(String(item?.max_score ?? 5))
  const [rubric, setRubric] = useState(
    (item?.rubric ?? []).map((s) => ({ step: s.step, points: String(s.points) })),
  )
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
    rubric: type === 'short' ? rubric.map((r) => ({ step: r.step.trim(), points: Number(r.points) })) : [],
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
        <Field label="题型">
          <select
            className="field"
            value={type}
            onChange={(e) => setType(e.target.value === 'mcq' ? 'mcq' : 'short')}
          >
            <option value="mcq">选择题</option>
            <option value="short">简答题</option>
          </select>
        </Field>
        <Field label="知识点">
          <input
            required
            maxLength={128}
            className="field"
            value={knowledge}
            onChange={(e) => setKnowledge(e.target.value)}
          />
        </Field>
        <Field label="难度">
          <Difficulty value={difficulty} change={setDifficulty} />
        </Field>
        <Field label="分值">
          <input
            required
            className="field"
            type="number"
            min={0.1}
            step={0.1}
            value={points}
            onChange={(e) => setPoints(e.target.value)}
          />
        </Field>
      </div>
      <Field label="题干">
        <textarea
          required
          minLength={4}
          rows={3}
          className="field"
          value={stem}
          onChange={(e) => setStem(e.target.value)}
          placeholder="输入题干，支持行内和独立的 LaTeX 公式。"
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
                  value={s}
                  onChange={(e) => setOptions(options.map((t, index) => (index === i ? e.target.value : t)))}
                />
              </Field>
            ))}
          </div>
          <div className="row">
            <span className="text-sm font-medium">正确答案</span>
            {Array.from('ABCD', (key) => (
              <button
                key={key}
                type="button"
                className={key === choice ? 'btn primary' : 'btn'}
                aria-pressed={key === choice}
                onClick={() => setChoice(key)}
              >
                {key}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <Field label="参考答案">
            <textarea
              required
              className="field"
              rows={3}
              value={response}
              onChange={(e) => setResponse(e.target.value)}
            />
          </Field>
          <div className="row justify-between">
            <strong className="text-sm">评分步骤</strong>
            <button
              className="teacher-action"
              type="button"
              onClick={() => {
                const remaining = Math.max(0.5, Number((+points - sum).toFixed(1)))
                setRubric([...rubric, { step: '', points: String(remaining) }])
              }}
            >
              <Plus size={15} />
              添加步骤
            </button>
          </div>
          {rubric.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_76px_36px] items-center gap-2">
              <input
                className="field"
                required
                maxLength={300}
                placeholder={'第 ' + (i + 1) + ' 步评分标准'}
                aria-label={'第 ' + (i + 1) + ' 步评分标准'}
                value={r.step}
                onChange={(e) =>
                  setRubric(rubric.map((s, j) => (i === j ? { ...s, step: e.target.value } : s)))
                }
              />
              <input
                className="field"
                required
                type="number"
                min={0.1}
                step={0.1}
                aria-label={'第 ' + (i + 1) + ' 步分值'}
                value={r.points}
                onChange={(e) =>
                  setRubric(rubric.map((s, j) => (i === j ? { ...s, points: e.target.value } : s)))
                }
              />
              <button
                aria-label="移除步骤"
                title="移除步骤"
                className="btn ghost"
                type="button"
                onClick={() => setRubric(rubric.filter((_, j) => i !== j))}
              >
                <X size={16} />
              </button>
            </div>
          ))}
          {!!rubric.length && (
            <p className={sum !== +points ? 'text-[var(--rose)] text-sm' : 'muted text-sm'}>
              步骤合计 {sum} 分{sum !== +points && '，与题目分值不一致，请核对。'}
            </p>
          )}
        </>
      )}
      <Field label="解析">
        <textarea
          className="field"
          rows={3}
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          placeholder="说明解题过程和易错点"
        />
      </Field>
      <div className="teacher-inset">
        <div className="text-xs muted mb-4 flex items-center gap-2">
          <Eye size={15} />
          实时预览
        </div>
        <Preview question={question} live />
      </div>
      {error && <ErrorNotice error={error} />}
      <div className="row justify-end">
        <button type="button" className="btn" onClick={cancel} disabled={busy}>
          取消
        </button>
        <button className="btn primary" disabled={busy}>
          <Save size={16} />
          {busy ? '保存中…' : '保存题目'}
        </button>
      </div>
    </form>
  )
}

function Editor({ quiz, close }: { quiz: Quiz; close: () => void }) {
  const { notify } = useWorkspace()
  const [meta, setMeta] = useState<QuizSummaryOut>(quiz)
  const [title, setTitle] = useState(quiz.title)
  const [subject, setSubject] = useState(quiz.subject)
  const [province, setProvince] = useState(quiz.province_code)
  const [questions, setQuestions] = useState(quiz.questions)
  const [editing, setEditing] = useState<number | 'new'>()
  const [remove, setRemove] = useState<Question>()
  const { busy, error, run } = useAction()
  const published = meta.status === 'published'
  const dirty = title !== meta.title || subject !== meta.subject || province !== meta.province_code
  const total = Number(questions.reduce((n, q) => n + q.max_score, 0).toFixed(3))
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
    setEditing(undefined)
    notify('题目已保存')
  }
  const colliding = editing !== undefined || busy
  return (
    <div className="stack">
      <PageTitle title="编辑试卷" description={questions.length + ' 道题，共 ' + total + ' 分'}>
        <button className="btn" onClick={close} disabled={busy}>
          <ArrowLeft size={16} />
          返回工坊
        </button>
        <button
          className={published ? 'btn' : 'btn primary'}
          disabled={colliding || (!published && !questions.length)}
          onClick={() => run(() => update(true))}
        >
          {published ? <Undo2 size={16} /> : <Send size={16} />}
          {published ? '撤回草稿' : '发布试卷'}
        </button>
      </PageTitle>
      <section className="card stack">
        <div className="row justify-between">
          <div className="row">
            <h2 className="section-title">试卷信息</h2>
            <Status status={meta.status} />
          </div>
          <button
            className="teacher-action disabled:opacity-50"
            disabled={busy || !dirty}
            onClick={() => run(() => update(false))}
          >
            <Save size={15} />
            保存信息
          </button>
        </div>
        <div className="grid gap-3 grid-cols-2 md:grid-cols-[2fr_1fr_1fr]">
          <div className="col-span-2 md:col-span-1">
            <Field label="标题">
              <input
                className="field"
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
          </div>
          <Field label="学科">
            <Subjects value={subject} change={setSubject} />
          </Field>
          <Field label="考区">
            <Provinces value={province} change={setProvince} />
          </Field>
        </div>
        {published && <p className="muted text-sm">当前试卷已发布，保存的修改会对学生立即生效。</p>}
        {error && <ErrorNotice error={error} />}
      </section>
      {questions.map((q, i) => (
        <article key={q.id} className="card stack">
          <div className="flex flex-wrap gap-3 items-center justify-between">
            <div className="row">
              <strong>第 {i + 1} 题</strong>
              <span className="badge">{q.q_type === 'mcq' ? '选择题' : '简答题'}</span>
              <span className="muted text-sm">
                <MathText text={q.knowledge_point} /> · {levels[q.difficulty - 1]} · {q.max_score} 分
              </span>
            </div>
            {editing !== q.id && (
              <div className="teacher-actions">
                <button disabled={colliding} className="btn ghost" onClick={() => setEditing(q.id)}>
                  <Pencil size={16} />
                  编辑
                </button>
                <button
                  disabled={colliding}
                  title="删除题目"
                  aria-label="删除题目"
                  className="btn ghost"
                  onClick={() => setRemove(q)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            )}
          </div>
          {editing === q.id ? (
            <EditQuestion item={q} quizId={quiz.id} finish={finish} cancel={() => setEditing(undefined)} />
          ) : (
            <Preview question={q} />
          )}
        </article>
      ))}
      {editing === 'new' ? (
        <section className="card stack">
          <h2 className="section-title">第 {questions.length + 1} 题</h2>
          <EditQuestion quizId={quiz.id} finish={finish} cancel={() => setEditing(undefined)} />
        </section>
      ) : (
        <div className="text-center">
          {!questions.length && <Empty title="试卷尚无题目" description="添加第一道题目，保存后即可发布。" />}
          <button className="btn" disabled={colliding} onClick={() => setEditing('new')}>
            <Plus size={17} />
            添加题目
          </button>
        </div>
      )}
      {remove && (
        <ConfirmDelete
          title="删除题目"
          cancel={() => setRemove(undefined)}
          remove={async () => {
            await api.delete('/api/quizzes/' + quiz.id + '/questions/' + remove.id)
            setQuestions(questions.filter((q) => q.id !== remove.id))
            setRemove(undefined)
            notify('题目已删除')
          }}
        >
          确定删除第 {questions.findIndex((q) => q.id === remove.id) + 1}{' '}
          题吗？学生对该题的作答和错题记录也会一并删除，无法恢复。
        </ConfirmDelete>
      )}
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
    <div className="stack">
      <button className="btn self-start" onClick={close}>
        返回工坊
      </button>
      <ErrorNotice error={error} retry={reload} />
    </div>
  ) : (
    data && <Editor quiz={data} close={close} />
  )
}
