import assert from 'node:assert/strict'
import test from 'node:test'
import { DRAFT_TTL, LearnDrafts } from '../src/student/learnDraft.ts'
import { ocrRequest, reviewIds, submissionTopic, TOPIC_LIMIT, wrongBookTopic } from '../src/student/learnQuestion.ts'

function tab() {
  const items = new Map()
  return {
    get length() { return items.size },
    key: i => Array.from(items.keys())[i],
    getItem: k => items.get(k) ?? null,
    setItem: (k, v) => items.set(k, v),
    removeItem: k => items.delete(k),
  }
}

const photo = 'data:image/png;base64,cHJpdmF0ZQ=='
const draft = { text: '受力分析', subject: 'physics', image: photo, missingImage: false, skipProbe: false }

test('Draft text survives reload only in the same tab, server, user and classroom', () => {
  const storage = tab()
  const owner = new LearnDrafts('local', 'one', storage)
  owner.save('home', draft)
  owner.save(7, { ...draft, text: '加速度方向？' })
  owner.save(8, { ...draft, text: '' })
  assert.equal(owner.read('home').image, photo)
  for (let i = 0; i < storage.length; i++) {
    assert.doesNotMatch(storage.getItem(storage.key(i)), /base64|image\/png|cHJpdmF0ZQ/)
  }
  const restored = new LearnDrafts('local', 'one', storage)
  assert.deepEqual(restored.read('home'), { ...draft, image: null, missingImage: true })
  assert.equal(restored.read(7).text, '加速度方向？')
  assert.equal(restored.read(8).missingImage, true)
  assert.equal(restored.read(9), null)
  for (const other of [
    new LearnDrafts('remote', 'one', storage),
    new LearnDrafts('local', 'two', storage),
    new LearnDrafts('local', 'one', tab()),
  ]) assert.equal(other.read('home'), null)
})

test('Discard, empty input and logout clear the intended slots only', () => {
  const storage = tab()
  const a = new LearnDrafts('local', 'one', storage)
  const b = new LearnDrafts('local', 'two', storage)
  storage.setItem('unrelated', 'keep')
  for (const slot of ['home', 7, 8]) a.save(slot, draft)
  b.save('home', draft)
  a.remove('home')
  a.save(7, { ...draft, text: ' ', image: null })
  assert.equal(a.read('home'), null)
  assert.equal(a.read(7), null)
  assert.equal(a.read(8).image, photo)
  a.prune('logout')
  assert.equal(a.read(8), null)
  assert.equal(storage.length, 2)
  assert.equal(storage.getItem('unrelated'), 'keep')
  assert.equal(new LearnDrafts('local', 'two', storage).read('home').text, draft.text)
})

test('Restoring does not renew the deadline. Expiry removes inactive slots and malformed data', t => {
  let now = 10
  t.mock.method(Date, 'now', () => now)
  const storage = tab()
  const owner = new LearnDrafts('local', 'one', storage)
  owner.save(1, draft)
  owner.save(2, draft)
  now += DRAFT_TTL - 1
  assert.equal(owner.read(1).image, photo)
  now++
  assert.equal(owner.read(1), null)
  owner.prune()
  assert.equal(storage.length, 0)
  for (const text of ['oops', 'null', '{"expiresAt":1e99}', '{"text":3}']) {
    storage.setItem(owner.scope + 'home', text)
    assert.equal(owner.read('home'), null)
    assert.equal(storage.length, 0)
  }
})

test('Blocked storage keeps an in-memory copy and quota failures discard obsolete text', () => {
  const storage = tab()
  const owner = new LearnDrafts('local', 'one', storage)
  owner.save(7, draft)
  storage.setItem = () => { throw new Error('quota') }
  owner.save(7, { ...draft, text: '新的问题' })
  assert.equal(owner.read(7).text, '新的问题')
  assert.equal(new LearnDrafts('local', 'one', storage).read(7), null)
  const blocked = new LearnDrafts('local', 'one', null)
  blocked.save(7, draft)
  assert.equal(blocked.read(7).image, photo)
  blocked.remove(7)
  assert.equal(blocked.read(7), null)
})

test('An OCR retry snapshot contains only the selected question and its original settings', () => {
  const row = { question_md: '  求导数  ', subject: 'math', image_data_url: photo,
    plan_item_id: 'unrelated', vault_chunk_id: 'unrelated', use_personal_vault: true }
  const request = ocrRequest(row, false)
  row.subject = 'chemistry'
  row.question_md = '另一道题'
  assert.deepEqual(request, { topic: '求导数', subject: 'math', defer_run: true,
    skip_probe: false, mode: 'teach', use_personal_vault: false })
})

const ids = { submission: 17, answer: 23 }
const answer = {
  answer_id: 23, question_id: 33, stem: '题干'.repeat(230) + '末尾条件', q_type: 'mcq',
  options: ['A. 第一项', '第二项', '长选项'.repeat(100), '最后一项'],
  knowledge_point: '力学', student_answer: 'B', correct_answer: 'A',
  is_correct: false, score: 0, max_score: 5, explanation: '原版解析',
}
const data = { submission_id: 17, student_id: 'one', subject: 'physics',
  answers: [{ ...answer, answer_id: 1, question_id: 23, stem: '其他题干' }, answer] }

test('Review resolves the exact answer ID and preserves stem, options, mark and permitted explanation', () => {
  assert.deepEqual(reviewIds(new URLSearchParams('review_submission=17&review_answer=23')), ids)
  const text = submissionTopic(data, ids, 'one')
  for (const original of [answer.stem, ...answer.options, '我的作答：B', '参考答案：A', '得分：0/5', '原版解析']) {
    assert.ok(text.includes(original))
  }
  assert.doesNotMatch(text, /其他题干|A\. A\./)
  assert.match(text, /D\. 最后一项/)
  const pending = submissionTopic({ ...data, answers: [{ ...answer, is_correct: null }] }, ids, 'one')
  assert.match(pending, /尚未评分/)
  assert.doesNotMatch(pending, /得分：0/)
})

test('Invalid IDs, stale submissions, mismatched owners, absent or ambiguous answers fail closed', () => {
  for (const raw of ['', '0', '-1', '17.0', '1e3', '9007199254740992', '17&review_submission=18']) {
    assert.throws(() => reviewIds(new URLSearchParams('review_submission=' + raw + '&review_answer=23')))
  }
  for (const patch of [
    { submission_id: 18 }, { student_id: 'two' }, { answers: [data.answers[0]] },
    { answers: [answer, answer] }, { answers: [{ ...answer, options: [] }] },
  ]) assert.throws(() => submissionTopic({ ...data, ...patch }, ids, 'one'))
})

test('Oversized review and wrong-book prompts remain editable in full, including the last choice', () => {
  const long = { ...answer, stem: '长'.repeat(TOPIC_LIMIT) }
  const review = submissionTopic({ ...data, answers: [long] }, ids, 'one')
  const wrong = wrongBookTopic({ ...long, answer: 'A' }, 'C')
  for (const prompt of [review, wrong]) {
    assert.ok(prompt.length > TOPIC_LIMIT)
    assert.ok(prompt.includes(long.stem))
    assert.match(prompt, /D\. 最后一项/)
  }
  assert.match(wrong, /这次重做的答案：C/)
  assert.doesNotMatch(wrong, /我的作答：B/)
})
