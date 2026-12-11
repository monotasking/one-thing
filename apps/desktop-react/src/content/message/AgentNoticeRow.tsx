import { memo, type ReactNode } from 'react'
import { resolveIcon } from '../../components/icons'
import { useT } from '../../i18n'
import { useQuery } from '../../data/kernel'
import { acpAgentsQuery } from '../../data/acp-agents-source'
import type { AgentNotice } from '../../data/agent-notices-source'
import type { LedgerNotice } from '../../data/chat-view-types'
import { ButtonBase } from '../../ui/ButtonBase'
import s from './AgentNoticeRow.module.css'

const BellIcon = resolveIcon('Bell')

export const AgentNoticeLine = memo(function AgentNoticeLine({ notice }: { notice: AgentNotice }) {
  const t = useT()
  const roster = useQuery(acpAgentsQuery)
  const row = roster.data?.find((state) => state.config.id === notice.agentId)
  const agent = row?.config.name || row?.agentInfo?.name || notice.agentId
  return (
    <NoticeLine level={notice.level} who={t('chat.agentNotice.label', { agent })} title={notice.title} message={notice.message} />
  )
})

export const LedgerNoticeLine = memo(function LedgerNoticeLine({ notice }: { notice: LedgerNotice }) {
  const target = notice.openSessionId
  return (
    <NoticeLine
      level={notice.level}
      who={notice.who}
      message={notice.message}
      onOpen={target === undefined ? undefined : () => openNoticeSource(target)}
    />
  )
})

function openNoticeSource(sessionId: string): void {
  void import('../../expose/store').then(({ useExposeStore }) => useExposeStore.getState().enterSession(sessionId))
}

function NoticeLine({ level, who, title, message, onOpen }: {
  level: string
  who: string
  title?: string
  message: string
  onOpen?: () => void
}) {
  const body: ReactNode = (
    <>
      <BellIcon className={s.icon} strokeWidth={1.75} aria-hidden="true" />
      <span className={s.who}>{who}</span>
      {title && <span className={s.who}>{title}</span>}
      <span className={s.message}>{message}</span>
    </>
  )
  if (onOpen === undefined) {
    return (
      <p className={s.line} data-level={level} role="note">
        {body}
      </p>
    )
  }
  return (
    <ButtonBase className={`${s.line} ${s.open}`} data-level={level} data-notice-open="" onClick={onOpen}>
      {body}
    </ButtonBase>
  )
}
