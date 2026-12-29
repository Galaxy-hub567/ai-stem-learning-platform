import { RotateCcw, Trash2 } from 'lucide-react'
import { TactileButton } from '../design'
import { plainMathLabel } from '../ui'
import { levels, SubjectTag } from './shared'
import {
  describeRecoveryMaterial,
  type QuizRecoveryDraft,
  type RecoveryTaskStatus,
} from './quizRecovery'
import './quizRecovery.css'

export interface QuizRecoveryBarProps {
  status: RecoveryTaskStatus
  draft: QuizRecoveryDraft
  provinceLabel: string
  onRestore: () => void
  onDiscard: () => void
}

export default function QuizRecoveryBar({
  status,
  draft,
  provinceLabel,
  onRestore,
  onDiscard,
}: QuizRecoveryBarProps) {
  const material = describeRecoveryMaterial(draft)
  const levelName = levels[draft.difficulty - 1] ?? '中档'
  const isFailed = status === 'failed'

  return (
    <div
      className={'tw-recovery-card' + (isFailed ? ' tw-recovery-card--failed' : '')}
      role="region"
      aria-label="本次出题参数恢复"
    >
      <div className="tw-recovery-card__head">
        <div className="tw-recovery-card__copy">
          <div className="tw-recovery-card__title">
            <RotateCcw size={14} className="tw-recovery-card__title-icon" aria-hidden="true" />
            <span>
              {isFailed ? '已保留本次出题参数，不会自动重试' : '任务已取消，已保留本次出题参数'}
            </span>
          </div>
          <p className="tw-recovery-card__desc">
            {isFailed
              ? '排查网络或模型故障后，可一键恢复原表单核对，由您手动确认重新发起。'
              : '如需调整材料、难度或题量，可恢复原表单核对后再手动发起。'}
          </p>
        </div>
      </div>

      <dl className="tw-recovery-summary">
        <div className="tw-recovery-summary__item">
          <dt className="tw-recovery-summary__label">试卷标题</dt>
          <dd className="tw-recovery-summary__value">
            {draft.title.trim() ? plainMathLabel(draft.title) : '自动按学科与考点命名'}
          </dd>
        </div>
        <div className="tw-recovery-summary__item">
          <dt className="tw-recovery-summary__label">学科 · 考区</dt>
          <dd className="tw-recovery-summary__value">
            <SubjectTag subject={draft.subject} />
            <span>{provinceLabel}</span>
          </dd>
        </div>
        <div className="tw-recovery-summary__item">
          <dt className="tw-recovery-summary__label">难度与题量</dt>
          <dd className="tw-recovery-summary__value">
            <span>
              {levelName} · {draft.difficulty} 级
            </span>
            <span className="muted">·</span>
            <span className="font-mono">
              选择 {draft.mcq_count} 题 / 简答 {draft.short_count} 题
            </span>
          </dd>
        </div>
        {draft.knowledge_focus.trim() && (
          <div className="tw-recovery-summary__item">
            <dt className="tw-recovery-summary__label">重点知识点</dt>
            <dd className="tw-recovery-summary__value">{draft.knowledge_focus}</dd>
          </div>
        )}
        <div className="tw-recovery-summary__item tw-recovery-summary__item--full">
          <dt className="tw-recovery-summary__label">出题材料</dt>
          <dd className="tw-recovery-summary__value">
            <span>{plainMathLabel(material.summary)}</span>
            {material.preview && (
              <span className="tw-recovery-summary__preview">{material.preview}</span>
            )}
          </dd>
        </div>
      </dl>

      <div className="tw-recovery-actions">
        <TactileButton
          variant="primary"
          size="sm"
          iconLeft={<RotateCcw size={14} />}
          onClick={onRestore}
        >
          恢复表单并确认重发
        </TactileButton>
        <TactileButton
          variant="ghost"
          size="sm"
          iconLeft={<Trash2 size={14} />}
          onClick={onDiscard}
        >
          放弃并清理暂存
        </TactileButton>
      </div>
    </div>
  )
}
