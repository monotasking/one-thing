import type { InlineMentionProps } from '../../content/inline-mentions'
import { GitBranch } from '../../components/icons'
import { useT } from '../../i18n'
import chip from '../../references/ReferenceChip.module.css'
import { ButtonBase } from '../../ui/ButtonBase'
import { Tooltip } from '../../ui/Tooltip'
import { openThread } from '../open-thread'
import { threadMentionText } from '../thread-mention'
import { threadTitleOf } from './session-title'
import { statusWord, useSidebar, useSidebarStarted } from './ProjectView'

export function ThreadMention({ sessionId, match, plain }: InlineMentionProps) {
  const t = useT()
  useSidebarStarted()
  const ordinal = Number(match[1])
  const row = useSidebar((st) => [...(st.threads.get(sessionId)?.values() ?? [])].find((one) => one.ordinal === ordinal))
  if (row === undefined) return <>{match[0]}</>
  const title = threadTitleOf(row.title, row.ordinal, t)
  const { tail } = threadMentionText(match, row.title)
  if (plain) return <span data-ref-kind="thread">{title}{tail}</span>
  return (
    <>
      <Tooltip content={statusWord(row.status, t)} side="top">
        <ButtonBase className={chip.ref} data-ref-kind="thread" data-testid={`thread-mention-${row.id}`} onClick={() => openThread(row.id)}>
          <GitBranch className={chip.refIcon} strokeWidth={1.75} aria-hidden="true" />
          <span className={chip.refName}>{title}</span>
        </ButtonBase>
      </Tooltip>
      {tail}
    </>
  )
}
