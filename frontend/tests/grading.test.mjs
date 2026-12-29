import test from 'node:test'
import assert from 'node:assert/strict'
import { feedbackText, gradeLabel, gradeState, isPerfect, markState } from '../src/grading.ts'

const full = { is_correct: true, score: 5, max_score: 5 }
const partial = { ...full, score: 3 }
const wrong = { ...full, is_correct: false, score: 0 }
const unmarked = { ...wrong, is_correct: null }

test('Only a complete full-score submission qualifies as perfect', () => {
  assert.equal(isPerfect('graded', [full], 5, 5), true)
  assert.equal(isPerfect('graded', [], 0, 0), false)
  assert.equal(isPerfect('graded', [full], 4, 5), false)
  assert.equal(isPerfect('graded', [full, wrong], 5, 10), false)
  assert.equal(isPerfect('graded', [full, unmarked], 5, 10), false)
})

test('Partial credit is reviewable even above the mastery threshold', () => {
  assert.equal(markState(partial), 'partial')
  assert.equal(markState({ ...partial, is_correct: false, score: 1 }), 'partial')
  assert.equal(markState(unmarked), 'unmarked')
  assert.equal(markState(wrong), 'wrong')
  assert.equal(isPerfect('graded', [partial], 3, 5), false)
})

test('Failed and pending submissions stay in the open queue', () => {
  assert.equal(gradeState('grading_failed'), 'failed')
  assert.equal(gradeState('pending_short_grading'), 'pending')
  assert.equal(gradeState('graded', [unmarked]), 'pending')
  assert.equal(gradeState('graded', [partial]), 'graded')
  assert.equal(gradeState('unknown'), 'pending')
  assert.match(gradeLabel('grading_failed'), /失败/)
  assert.equal(isPerfect('grading_failed', [full], 5, 5), false)
})

test('Legacy queue placeholders are removed without losing real feedback', () => {
  const note = '【教师复核】补充理由'
  assert.equal(feedbackText('等待后台 AI 按步骤采分点批改...\n' + note), note)
  assert.equal(feedbackText('等待后台 AI 按步骤采分点批改...'), '')
  assert.equal(feedbackText('得分点 1\n' + note), '得分点 1\n' + note)
})
