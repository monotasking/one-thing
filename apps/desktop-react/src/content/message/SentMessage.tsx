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

function SentBody({ sessionId, messageId, text }: { sessionId: string; messageId: string; text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return blocks.map(({ block, offset }, index) => (
    <BlockView key={blockKey(messageId, index, block, offset)} block={block} ctx={{ messageId, streaming: false, sessionId }} />
  ))
}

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
  return (
    <div className={s.sent} data-testid="sent-message" data-sender={senderId}>
      <div className={s.head}>
        {Sender && <Sender sessionId={sessionId} senderId={senderId} />}
        {body === '' && <span className={s.note}>{sentState(text) ?? t('chat.sentFinished')}</span>}
      </div>
      {body !== '' && (
        <ClampedBody t={t}>
          <div className={s.body}>
            <SentBody sessionId={sessionId} messageId={messageId} text={body} />
          </div>
        </ClampedBody>
      )}
      {attachments && attachments.length > 0 && <UserFiles sessionId={sessionId} attachments={attachments} />}
    </div>
  )
})
