import { memo, useMemo } from 'react'
import { useT } from '../../i18n'
import type { MessageAttachmentMetadata } from '../../data/message-attachments'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import { ClampedBody } from '../blocks/shell/BlockShell'
import { parseMarkdown } from '../markdown/parse'
import { messageSender, sentBody, sentState } from '../message-senders'
import { UserFiles } from '../user-attachments'
import s from './SentMessage.module.css'

export const SentMessage = memo(function SentMessage({ sessionId, messageId, senderId, text, attachments }: {
  sessionId: string
  messageId: string
  senderId: string
  text: string
  attachments?: readonly MessageAttachmentMetadata[]
}) {
  const t = useT()
  const Sender = messageSender()?.Component
  const body = sentBody(text)
  const blocks = useMemo(() => parseMarkdown(body), [body])
  return (
    <div className={s.sent} data-testid="sent-message" data-sender={senderId}>
      <div className={s.head}>
        {Sender && <Sender sessionId={sessionId} senderId={senderId} />}
        {body === '' && <span className={s.note}>{sentState(text) ?? t('chat.sentFinished')}</span>}
      </div>
      {blocks.length > 0 && (
        <ClampedBody t={t}>
          <div className={s.body}>
            {blocks.map(({ block, offset }, index) => (
              <BlockView key={blockKey(messageId, index, block, offset)} block={block} ctx={{ messageId, streaming: false, sessionId }} />
            ))}
          </div>
        </ClampedBody>
      )}
      {attachments && attachments.length > 0 && <UserFiles sessionId={sessionId} attachments={attachments} />}
    </div>
  )
})
