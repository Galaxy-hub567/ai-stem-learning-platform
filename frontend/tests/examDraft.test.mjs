import assert from 'node:assert/strict'
import test from 'node:test'
import {
  draftKey, examOwner, examSubmission, newDraft, questionChanges, readDrafts, saveDraft,
} from '../src/student/examDraft.ts'

const owner = examOwner('same-origin', 's1')
const quiz = {
  id: 17, quiz_version: 'revision:1', title: '合成测验',
  questions: [
    { id: 3, quiz_id: 17, q_type: 'mcq', stem: '原题', options: ['甲', '乙'], answer: 'B' },
    { id: 8, quiz_id: 17, q_type: 'short', stem: '写出过程', options: [], explanation: '不应暂存' },
  ],
}

function session(t) {
  const map = new Map()
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    get length() { return map.size },
    key: i => [...map.keys()][i],
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
  } })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor)
    else delete globalThis.sessionStorage
  })
  return map
}

test('A version change never restores answers by question ID, even with identical visible questions', t => {
  const storage = session(t)
  const first = newDraft(quiz, 'exam')
  first.answers = { 3: 'A', 8: '第一步\n第二步' }
  first.index = 1
  first.flagged = [8]
  first.conflict = '试卷已更新'
  assert.equal(saveDraft(owner, first), true)
  const next = newDraft({ ...quiz, quiz_version: 'revision:2' }, 'exam')
  assert.notEqual(first.attemptId, next.attemptId)
  assert.notEqual(draftKey(owner, next), draftKey(owner, first))
  assert.deepEqual(examSubmission(next).answers.map(a => a.student_answer), ['', ''])
  next.answers = { 3: 'B' }
  assert.equal(saveDraft(owner, next), true)
  assert.equal(storage.size, 2)
  assert.doesNotMatch(storage.get(draftKey(owner, first)), /"answer"|"explanation"|不应暂存/)
  const old = readDrafts(owner).find(d => d.version === first.version)
  assert.equal(old.questions[0].stem, '原题')
  assert.equal(old.answers[8], '第一步\n第二步')
  assert.equal(old.index, 1)
  assert.deepEqual(old.flagged, [8])
  assert.throws(() => examSubmission(old))
  assert.throws(() => examSubmission(old, true))
  storage.delete(draftKey(owner, next))
  assert.deepEqual(readDrafts(owner).map(d => d.version), [first.version])
})

test('A lost response can replay only the previously confirmed body after a reload and later edits', t => {
  session(t)
  const d = newDraft(quiz, 'remediation')
  assert.throws(() => examSubmission(d, true))
  d.answers = { 3: 'A', 8: '  原答案  ' }
  const confirmed = examSubmission(d)
  assert.deepEqual(confirmed, {
    quiz_version: quiz.quiz_version, attempt_id: d.attemptId, mode: 'remediation',
    answers: [{ question_id: 3, student_answer: 'A' }, { question_id: 8, student_answer: '原答案' }],
  })
  d.pending = confirmed.answers
  d.answers[8] = '后来编辑的答案'
  saveDraft(owner, d)
  const [restored] = readDrafts(owner)
  assert.deepEqual(examSubmission(restored, true), confirmed)
  assert.equal(restored.answers[8], '后来编辑的答案')
})

test('Draft discovery isolates servers, students, modes and quizzes and skips corrupt records', t => {
  const storage = session(t)
  const base = { ...newDraft(quiz, 'exam'), answers: { 3: 'B' } }
  for (const scope of [owner, examOwner('same-origin', 's2'), examOwner('remote', 's1')]) {
    saveDraft(scope, base)
  }
  saveDraft(owner, { ...base, mode: 'remediation' })
  saveDraft(owner, { ...base, quizId: 18, questions: base.questions.map(q => ({ ...q, quiz_id: 18 })) })
  storage.set(owner + 'broken', '{')
  const invalid = { ...base, version: 'corrupt', index: 10 }
  storage.set(draftKey(owner, invalid), JSON.stringify(invalid))
  assert.equal(readDrafts(owner).length, 3)
  assert.equal(readDrafts(examOwner('remote', 's1')).length, 1)
  assert.deepEqual(readDrafts(examOwner('remote', 's2')), [])
  globalThis.sessionStorage.setItem = () => { throw new Error('QuotaExceededError') }
  assert.equal(saveDraft(owner, base), false)
})

test('Comparison reports visible changes and does not guess at a hidden answer change', () => {
  const before = quiz.questions
  assert.deepEqual(questionChanges(before, [{ ...before[0], answer: 'A' }, before[1]]), [])
  assert.deepEqual(questionChanges(before, [
    { ...before[0], stem: '不同题干', options: ['乙', '甲'] }, { ...before[1], id: 9 },
  ]), ['第 1 题的题干、选项已修改', '新增第 2 题', '已删除原第 2 题'])
})
