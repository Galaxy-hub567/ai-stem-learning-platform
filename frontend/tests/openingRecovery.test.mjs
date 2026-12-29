import assert from 'node:assert/strict'
import test from 'node:test'
import { openingState, openingVaultChoice } from '../src/student/openingRecovery.ts'

const question = {
  role: 'user',
  mode: 'user',
  content_md: '请结合图片讲解向量的定义和运算。',
  widget: { kind: 'user_image', image_data_url: 'data:image/png;base64,c3ludGhldGlj' },
}
const failure = { role: 'assistant', mode: 'llm_error', widget: null }
const lesson = {
  phase: 'teaching',
  current_node_id: '',
  extracted_at: null,
  plan: { nodes: [], edges: [] },
  evidence: { total_records: 0 },
  turns: [question, failure],
}

test('Only a deferred question starts automatically, even with a photo and an empty plan object', () => {
  assert.equal(openingState({ ...lesson, turns: [question], plan: {} }), 'deferred')
  for (const turns of [undefined, [], [failure], [question, question], [failure, question]]) {
    assert.equal(openingState({ ...lesson, turns }), null)
  }
})

test('An unavailable model or repeated failure remains a manual retry until a real reply arrives', () => {
  for (const phase of ['probing', 'teaching']) {
    for (const mode of ['unconfigured', 'llm_error', 'llm_error', 'live_llm']) {
      const reply = { ...failure, mode, content_md: '### 尚未连接大模型' }
      const snapshot = { ...lesson, phase, turns: [question, reply] }
      assert.equal(openingState(snapshot), mode === 'live_llm' ? null : mode)
    }
  }
})

test('No opening retry after a follow-up, demo, widget, share, plan, extraction, or learning evidence', () => {
  const demo = { ...failure, role: 'demo_artifact' }
  for (const patch of [
    { turns: [...lesson.turns, question] },
    { turns: [...lesson.turns, question, failure] },
    { turns: [...lesson.turns, demo] },
    { turns: [question, demo] },
    { turns: [question, { ...failure, widget: { kind: 'quiz' } }] },
    { turns: [question, { ...failure, mode: 'offline_fallback' }] },
    { phase: 'completed' },
    { phase: 'planning' },
    { current_node_id: 'dir' },
    { extracted_at: '2026-06-10T00:00:00' },
    { plan: { nodes: [{ id: 'dir' }] } },
    { plan: { edges: [{ from: 'dir', to: 'sum' }] } },
    { plan: { share_source: { slug: 'shared' } } },
    { plan: null },
    { plan: { nodes: { id: 'bad-shape' } } },
    { plan: { edges: 'invalid' } },
    { evidence: { total_records: 1 } },
    { evidence: undefined },
  ]) {
    assert.equal(openingState({ ...lesson, ...patch }), null, JSON.stringify(patch))
  }
})

test('Opening reuses the launch selection, honors a pause and defers to saved choices on reopen', () => {
  assert.equal(openingVaultChoice(false, true), true)
  assert.equal(openingVaultChoice(false, false), false)
  assert.equal(openingVaultChoice(true, true), false)
  assert.equal(openingVaultChoice(true), false)
  assert.equal(openingVaultChoice(false), undefined)
})
