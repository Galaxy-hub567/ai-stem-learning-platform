export type TaskStatusTone = 'pending' | 'published' | 'failed' | 'cancelled'

const TASK_TYPE_LABELS: Record<string, string> = {
  generate_quiz: 'AI 智能出题',
  generate_guide: 'AI 专题讲义',
  remediate_wrong: '错题巩固卷',
  grade_short: '简答题自动批改',
  adaptive_topup: '自适应补题',
}

const TASK_STATUS_MAP: Record<string, { label: string; tone: TaskStatusTone }> = {
  queued: { label: '排队中', tone: 'pending' },
  running: { label: '处理中', tone: 'pending' },
  succeeded: { label: '已完成', tone: 'published' },
  failed: { label: '失败', tone: 'failed' },
  cancelled: { label: '已取消', tone: 'cancelled' },
}

const MODEL_CONFIG_ERROR_RE = /api[\s_-]?key|模型设置|模型选择器|未配置|尚未连接大模型|密钥|401|鉴权/i
const UNCONFIGURED_MODEL_TURN_RE = /(?:^|\n)\s*#{1,3}\s*尚未连接大模型(?=\s|$)|点击左下角模型选择器/

export function taskTypeLabel(taskType: string): string {
  return TASK_TYPE_LABELS[taskType] ?? taskType
}

export function taskStatusMeta(status: string): { label: string; tone: TaskStatusTone } {
  return TASK_STATUS_MAP[status] ?? { label: status, tone: 'pending' }
}

export function isActiveTaskStatus(status: string): boolean {
  return status === 'queued' || status === 'running'
}

export function isModelConfigError(message: string | null | undefined): boolean {
  return Boolean(message && MODEL_CONFIG_ERROR_RE.test(message))
}

export function isUnconfiguredModelTurn(markdown: string | null | undefined): boolean {
  return Boolean(markdown && UNCONFIGURED_MODEL_TURN_RE.test(markdown))
}
