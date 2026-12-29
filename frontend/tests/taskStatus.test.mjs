import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isActiveTaskStatus,
  isModelConfigError,
  isUnconfiguredModelTurn,
  taskStatusMeta,
  taskTypeLabel,
} from '../src/taskStatus.ts'

test('Cancelled tasks map to localized neutral status rather than pending or raw English', () => {
  assert.deepEqual(taskStatusMeta('cancelled'), { label: '已取消', tone: 'cancelled' })
  assert.deepEqual(taskStatusMeta('queued'), { label: '排队中', tone: 'pending' })
  assert.deepEqual(taskStatusMeta('running'), { label: '处理中', tone: 'pending' })
  assert.deepEqual(taskStatusMeta('succeeded'), { label: '已完成', tone: 'published' })
  assert.deepEqual(taskStatusMeta('failed'), { label: '失败', tone: 'failed' })
  assert.equal(isActiveTaskStatus('queued'), true)
  assert.equal(isActiveTaskStatus('running'), true)
  assert.equal(isActiveTaskStatus('cancelled'), false)
  assert.equal(taskTypeLabel('generate_quiz'), 'AI 智能出题')
})

test('Model configuration errors and stale unconfigured-LLM turns are detected accurately', () => {
  assert.equal(isModelConfigError('未配置 API Key，请前往模型设置'), true)
  assert.equal(isModelConfigError('HTTP 401 鉴权失败'), true)
  assert.equal(isModelConfigError('任务已由用户主动取消'), false)
  assert.equal(
    isUnconfiguredModelTurn(
      '### 尚未连接大模型\n\n当前左下角未配置可用模型，请先点击左下角模型选择器接入。',
    ),
    true,
  )
  assert.equal(isUnconfiguredModelTurn('### 尚未连接大模型\n\n请先配置模型。'), true)
  assert.equal(isUnconfiguredModelTurn('由牛顿第二定律可得 $F = ma$。'), false)
})
