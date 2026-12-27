import { memo } from 'react'
import { ChevronLeft, ChevronRight } from '../../components/icons'
import { useChatSourceOf } from '../../data/chat-source'
import type { ProjectedBranches } from '../../data/chat-view-types'
import { useT } from '../../i18n'
import { IconButton } from '../../ui/IconButton'
import s from './BranchSwitch.module.css'

export const BranchSwitch = memo(function BranchSwitch({
  sessionId,
  branches,
}: {
  sessionId: string
  branches: ProjectedBranches
}) {
  const t = useT()
  const show = useChatSourceOf(sessionId, (st) => st.showBranch)
  const backToCurrent = useChatSourceOf(sessionId, (st) => st.backToCurrent)
  const count = branches.ids.length
  const at = branches.index
  const go = (index: number) => {
    const target = branches.ids[index]
    if (index === branches.current) backToCurrent?.()
    else if (target !== undefined) show?.(target)
  }
  return (
    <div
      className={s.switch}
      role="group"
      aria-label={t('chat.branch.label', { n: at + 1, total: count })}
      data-branch-switch={`${at + 1}/${count}`}
    >
      <IconButton
        size="xs"
        look="ink"
        icon={ChevronLeft}
        label={t('chat.branch.prev')}
        disabled={!show || at <= 0}
        data-branch-step="prev"
        onClick={() => go(at - 1)}
      />
      <span className={s.reading}>{`${at + 1} / ${count}`}</span>
      <IconButton
        size="xs"
        look="ink"
        icon={ChevronRight}
        label={t('chat.branch.next')}
        disabled={!show || at >= count - 1}
        data-branch-step="next"
        onClick={() => go(at + 1)}
      />
    </div>
  )
})
