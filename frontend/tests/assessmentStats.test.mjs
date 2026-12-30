import assert from 'node:assert/strict'
import test from 'node:test'
import { averageLabel, snapshotNote, submissionSummary } from '../src/assessmentStats.ts'

test('Submitted, graded, pending and failed papers are separate counts', () => {
  assert.equal(submissionSummary({
    total_submissions: 30, graded_submissions: 26, pending_submissions: 3, failed_submissions: 1, unscored_submissions: 0,
  }), '已交 30 份 · 已出分 26 份 · 待批 3 份 · 批改失败 1 份')
})

test('An unavailable average is distinct from a graded zero', () => {
  assert.equal(averageLabel(null), '暂无已出分答卷')
  assert.equal(averageLabel(0), '平均得分率 0%')
  assert.equal(averageLabel(87.5), '平均得分率 87.5%')
})

test('Only the missing snapshot sources are disclosed', () => {
  assert.equal(snapshotNote({ question_fallback_count: 0, quiz_fallback_count: 0 }), '')
  assert.equal(snapshotNote({ question_fallback_count: 2, quiz_fallback_count: 0 }),
    '部分历史记录缺少快照，2 道旧题的考点取自当前题目。')
  assert.equal(snapshotNote({ question_fallback_count: 0, quiz_fallback_count: 1 }),
    '部分历史记录缺少快照，1 份旧答卷的学科与章节取自当前试卷。')
})
