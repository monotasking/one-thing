import { memo, useMemo } from 'react'
import { ChevronDown } from '../../components/icons'
import { useChatSourceOf } from '../../data/chat-source'
import type { ProjectedCompareEntry, ProjectedCompareRun } from '../../data/chat-view-types'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { Card } from '../../ui/Card'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import chat from '../ChatStream.module.css'
import { parseMarkdown } from '../markdown/parse'
import s from './CompareCard.module.css'

const ENTRY_TONE: Readonly<Record<ProjectedCompareEntry['status'], StatusDotTone>> = {
  pending: 'idle',
  streaming: 'info',
  completed: 'ok',
  failed: 'bad',
}

const ENTRY_WORD: Readonly<Record<ProjectedCompareEntry['status'], MessageKey>> = {
  pending: 'chat.compare.entry.pending',
  streaming: 'chat.compare.entry.streaming',
  completed: 'chat.compare.entry.completed',
  failed: 'chat.compare.entry.failed',
}

function runWord(run: ProjectedCompareRun): MessageKey {
  if (run.status === 'completed') return 'chat.compare.status.completed'
  if (run.status === 'failed') return 'chat.compare.status.failed'
  if (run.status === 'cancelled') return 'chat.compare.status.cancelled'
  const answered = run.entries.every((entry) => entry.status === 'completed' || entry.status === 'failed')
  return answered ? 'chat.compare.status.judging' : 'chat.compare.status.running'
}

export const CompareCard = memo(function CompareCard({
  sessionId,
  run,
  currentBranchId,
}: {
  sessionId: string
  run: ProjectedCompareRun
  currentBranchId?: string
}) {
  const t = useT()
  const show = useChatSourceOf(sessionId, (state) => state.showBranch)
  const verdict = useMemo(() => (run.verdict ? parseMarkdown(run.verdict) : []), [run.verdict])
  const origin = `${run.jobId}#verdict`
  return (
    <Card role="group" aria-label={t('chat.compare.card')} data-testid="chat-compare-card" data-compare-status={run.status}>
      <div className={s.head}>
        <span className={s.title}>{t('chat.compare.card')}</span>
        <span className={s.state}>{t(runWord(run))}</span>
      </div>
      <div className={s.entries}>
        {run.entries.map((entry, index) => {
          const label = `${entry.providerId}/${entry.modelId}`
          const current = entry.branchId !== undefined && entry.branchId === currentBranchId
          return (
            <ButtonBase
              key={`${index}:${label}`}
              className={s.entry}
              disabled={entry.branchId === undefined || !show}
              aria-current={current || undefined}
              aria-label={t('chat.compare.show', { model: label })}
              data-compare-entry={label}
              data-compare-entry-status={entry.status}
              onClick={() => {
                if (entry.branchId !== undefined) show?.(entry.branchId)
              }}
            >
              <StatusDot tone={ENTRY_TONE[entry.status]} />
              <span className={s.model}>{label}</span>
              <span className={s.word}>{current ? t('chat.compare.entry.current') : t(ENTRY_WORD[entry.status])}</span>
            </ButtonBase>
          )
        })}
      </div>
      {verdict.length > 0 && (
        <Fold defaultOpen>
          <div className={s.verdict}>
            <FoldTrigger className={s.verdictHead} data-testid="chat-compare-verdict-toggle">
              <span>{t('chat.compare.verdict')}</span>
              <ChevronDown className={s.chevron} strokeWidth={1.9} aria-hidden="true" />
            </FoldTrigger>
            <FoldBody className={`${chat.row} typeset`} data-testid="chat-compare-verdict">
              {verdict.map(({ block, offset }, index) => (
                <BlockView key={blockKey(origin, index, block, offset)} block={block} ctx={{ messageId: origin, streaming: false, sessionId }} />
              ))}
            </FoldBody>
          </div>
        </Fold>
      )}
    </Card>
  )
})
