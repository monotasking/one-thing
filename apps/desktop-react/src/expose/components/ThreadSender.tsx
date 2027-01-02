import type { MessageSenderProps } from '../../content/message-senders'
import { useT } from '../../i18n'
import { Buddy } from '../../ui/Buddy'
import { ButtonBase } from '../../ui/ButtonBase'
import { openThread } from '../open-thread'
import { useSidebar, useSidebarStarted } from './ProjectView'
import { sessionTitleOf, threadTitleOf } from './session-title'
import s from './ThreadSender.module.css'

function useSender({ sessionId, senderId }: MessageSenderProps) {
  const t = useT()
  useSidebarStarted()
  const parentId = useSidebar((st) => st.cards.get(sessionId)?.parentId)
  const id = senderId ?? parentId ?? undefined
  const row = useSidebar((st) => (id === undefined ? undefined : st.threads.get(sessionId)?.get(id)))
  const card = useSidebar((st) => (id === undefined ? undefined : st.cards.get(id)))
  const fromParent = id === undefined || id === parentId
  if (!fromParent) return { id, known: row !== undefined || card !== undefined, fromParent, title: threadTitleOf(row?.title ?? card?.title, row?.ordinal ?? card?.ordinal, t) }
  return { id, known: card !== undefined, fromParent, title: card === undefined ? t('chat.sent.session') : sessionTitleOf(card, t) }
}

export function ThreadSender(props: MessageSenderProps) {
  const { fromParent, title } = useSender(props)
  const mood = fromParent ? 'work' : 'done'
  return (
    <>
      <span className={s.face} data-mood={mood}><Buddy mood={fromParent ? 'look' : 'done'} still /></span>
      <span className={s.title}>{title}</span>
    </>
  )
}

export function ThreadSenderOpen(props: MessageSenderProps) {
  const t = useT()
  const { id, known, fromParent } = useSender(props)
  if (id === undefined || !known) return null
  return (
    <ButtonBase className={s.open} data-testid="sent-message-open" onClick={() => openThread(id)}>
      {t(fromParent ? 'chat.sent.openSession' : 'chat.sent.openThread')}
    </ButtonBase>
  )
}
