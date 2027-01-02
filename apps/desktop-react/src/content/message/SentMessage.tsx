import { memo, useMemo, useRef, useState } from 'react'
import { Blocks, ChevronRight, Clock, Terminal } from '../../components/icons'
import type { ProjectedWriter } from '../../data/chat-view-types'
import type { MessageAttachmentMetadata } from '../../data/message-attachments'
import { useT, type MessageKey } from '../../i18n'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { clockText } from '../../automation/automation-words'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import { useGeometryReport } from '../geometry-report'
import { parseMarkdown } from '../markdown/parse'
import { messageSender, sentBody, sentState } from '../message-senders'
import { endedCalls, sentGist } from '../sent-words'
import { UserFiles } from '../user-attachments'
import s from './SentMessage.module.css'

type PlainWriter = Exclude<ProjectedWriter, { kind: 'session' | 'parent' }>

const PLAIN: Readonly<Record<PlainWriter['kind'], { readonly Icon: typeof Clock; readonly name: MessageKey }>> = {
  task: { Icon: Terminal, name: 'chat.sent.task' },
  timer: { Icon: Clock, name: 'chat.sent.timer' },
  extension: { Icon: Blocks, name: 'chat.sent.extension' },
}

function Writer({ sessionId, writer }: { sessionId: string; writer: ProjectedWriter }) {
  const t = useT()
  if (writer.kind === 'session' || writer.kind === 'parent') {
    const Sender = messageSender()?.Component
    const senderId = writer.kind === 'session' ? writer.id : undefined
    return Sender ? <Sender sessionId={sessionId} senderId={senderId} /> : <span className={s.name}>{t('chat.sent.session')}</span>
  }
  const { Icon, name } = PLAIN[writer.kind]
  return (
    <>
      <span className={s.face}><Icon className={s.icon} strokeWidth={1.8} aria-hidden="true" /></span>
      <span className={s.name}>{writer.kind === 'extension' ? writer.id : t(name)}</span>
    </>
  )
}

function SentProse({ sessionId, messageId, text }: { sessionId: string; messageId: string; text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return blocks.map(({ block, offset }, index) => (
    <BlockView key={blockKey(messageId, index, block, offset)} block={block} ctx={{ messageId, streaming: false, sessionId }} />
  ))
}

function SentBody({ sessionId, messageId, writer, text }: { sessionId: string; messageId: string; writer: ProjectedWriter; text: string }) {
  const calls = writer.kind === 'task' ? endedCalls(text) : []
  if (calls.length > 0) {
    return calls.map((call, index) => (
      <pre key={index} className={s.call}>{call.ending === null ? call.label : `${call.label}\n\n${call.ending}`}</pre>
    ))
  }
  return <SentProse sessionId={sessionId} messageId={messageId} text={sentBody(text) || sentState(text) || text} />
}

export const SentMessage = memo(function SentMessage({ sessionId, messageId, writer, text, at, attachments }: {
  sessionId: string
  messageId: string
  writer: ProjectedWriter
  text: string
  at: number
  attachments?: readonly MessageAttachmentMetadata[]
}) {
  const t = useT()
  const report = useGeometryReport()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const Open = messageSender()?.Open
  const date = new Date(at)
  return (
    <div ref={rootRef} className={s.sent} data-testid="sent-message" data-writer={writer.kind} data-sender={writer.kind === 'session' ? writer.id : undefined}>
      <Fold anchored open={open} onOpenChange={(next) => setOpen(report.toggle({ el: rootRef.current, open: next, durationMs: 0 }))}>
        <FoldTrigger className={s.head} data-testid="sent-message-head">
          <Writer sessionId={sessionId} writer={writer} />
          <span className={s.gist}>{sentGist(writer, text, t)}</span>
          <span className={s.tail}>
            <time className={s.time} dateTime={date.toISOString()}>{clockText({ hour: date.getHours(), minute: date.getMinutes() })}</time>
            <ChevronRight className={s.chevron} strokeWidth={1.8} aria-hidden="true" />
          </span>
        </FoldTrigger>
        <FoldBody className={s.body}>
          {open && (
            <>
              <SentBody sessionId={sessionId} messageId={messageId} writer={writer} text={text} />
              {attachments && attachments.length > 0 && <UserFiles sessionId={sessionId} attachments={attachments} />}
              {Open && writer.kind === 'session' && <Open sessionId={sessionId} senderId={writer.id} />}
              {Open && writer.kind === 'parent' && <Open sessionId={sessionId} />}
            </>
          )}
        </FoldBody>
      </Fold>
    </div>
  )
})
