import test from 'node:test'
import assert from 'node:assert/strict'
import { assignmentLabel, assignmentSource, previewSource, previewState } from '../src/classroom/assignment.ts'

const previous = {
  id: 11, classroom_id: 4, share_slug: 'motion', created_at: '2026-08-01T11:00:00',
  ever_forked: true,
  my_progress: { session_id: 92, interacted: false, observed: false, transfer_passed: false },
}
const repeated = { ...previous, id: 12, created_at: '2026-08-02T11:00:00', my_progress: null }

test('the same artifact carries separate task identity on direct and preview forks', () => {
  assert.deepEqual(assignmentSource(repeated), {
    assignment_id: 12, classroom_id: 4, assignment_created_at: repeated.created_at,
  })
  assert.notDeepEqual(assignmentSource(previous), assignmentSource(repeated))
  const state = previewState(previous)
  assert.deepEqual(previewSource(state, 'motion'), assignmentSource(previous))
  assert.equal(previewSource(state, 'other'), undefined)
  assert.equal(previewSource(null, 'motion'), undefined)
  assert.equal(JSON.stringify(state).includes('session_id'), false)
})

test('a public copy or an old lesson never labels a new assignment as opened or completed', () => {
  assert.equal(assignmentLabel(repeated), '曾复刻此实验 · 本次未打开')
  assert.equal(assignmentLabel(previous), '本次已打开')
  const progress = (flags) => assignmentLabel({ ...previous, my_progress: { ...previous.my_progress, ...flags } })
  assert.equal(progress({ interacted: true }), '本次已打开 · 已作答')
  assert.equal(progress({ interacted: true, observed: true }), '本次已打开 · 已提交观察')
  assert.equal(progress({ interacted: true, transfer_passed: true }), '本次已打开 · 迁移已通过')
  assert.equal(progress({ interacted: true, observed: true, transfer_passed: true }), '本次已打开 · 已提交观察 · 迁移已通过')
})
