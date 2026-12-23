import type { MessageSenderProps } from '../../content/message-senders'
import { useT } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { threadLabel } from '../project-board-model'
import { focusProjectDrawer, useProjectDrawerStore } from '../project-drawer'
import { untitledThread, useSidebar, useSidebarStarted } from './ProjectView'
import s from './ThreadSender.module.css'

export function ThreadSender({ sessionId, senderId }: MessageSenderProps) {
  const t = useT()
  useSidebarStarted()
  const row = useSidebar((st) => st.threads.get(sessionId)?.get(senderId))
  const card = useSidebar((st) => st.cards.get(senderId))
  const title = row?.title ?? card?.title ?? untitledThread(t)
  if (row === undefined) return <span className={s.title}>{title}</span>
  const open = () => {
    useProjectDrawerStore.getState().showThread(sessionId, senderId)
    focusProjectDrawer(sessionId, 'auto')
  }
  return (
    <ButtonBase className={s.sender} data-testid="sent-message-open" onClick={open}>
      <span className={s.ordinal}>{threadLabel(row.ordinal)}</span>
      <span className={s.title}>{title}</span>
    </ButtonBase>
  )
}
