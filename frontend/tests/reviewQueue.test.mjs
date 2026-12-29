import assert from 'node:assert/strict'
import test from 'node:test'
import { nextUnreviewedShort } from '../src/teacher/reviewQueue.ts'

const pending = { q_type: 'short', teacher_override_score: null }
const gradedZero = { q_type: 'short', teacher_override_score: 0 }
const choice = { q_type: 'mcq', teacher_override_score: null }

test('review advances to the next short answer, skipping MCQs and scores of zero', () => {
  assert.equal(nextUnreviewedShort([pending, choice, gradedZero, pending], 0), 3)
})
test('review wraps within the same submission and excludes the answer being saved', () => {
  assert.equal(nextUnreviewedShort([choice, pending, pending], 2), 1)
  assert.equal(nextUnreviewedShort([choice, pending, gradedZero], 1), -1)
  assert.equal(nextUnreviewedShort([], 0), -1)
})
