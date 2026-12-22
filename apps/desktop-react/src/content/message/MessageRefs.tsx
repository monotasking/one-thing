import { memo } from 'react'
import { messageRefKind } from '../message-ref-kinds'
import type { MessageRef } from '../message-refs'
import { PermissionSlot } from '../permission/PermissionSlot'

const DONE: ReadonlySet<string> = new Set(['completed', 'failed', 'cancelled'])

export const MessageRefs = memo(function MessageRefs({
  sessionId,
  own,
  refs,
  streaming,
}: {
  sessionId: string
  own: readonly MessageRef[]
  refs: readonly MessageRef[]
  streaming: boolean
}) {
  const View = messageRefKind()?.Component
  return (
    <>
      {own.filter(({ call }) => !DONE.has(call.status)).map(({ call }) => (
        <PermissionSlot key={call.id} sessionId={sessionId} toolCallId={call.id} />
      ))}
      {View && refs.length > 0 && <View sessionId={sessionId} refs={refs} streaming={streaming} />}
    </>
  )
})
