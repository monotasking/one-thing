import { useCallback, useMemo } from 'react'
import { respondChatPermission, useChatSourceOf } from '../../data/chat-source'
import type { ProjectedMessage } from '../../data/chat-view-types'
import type { PermissionAsk } from '../../data/permission-ask'
import type { PermissionResponse } from '@shared/ipc/permissions'
import { PermissionCard } from './PermissionCard'
import cardStyles from './PermissionCard.module.css'

export function PermissionSlot({
  sessionId,
  toolCallId,
}: {
  sessionId: string
  toolCallId: string
}) {
  const ask = useChatSourceOf(sessionId, (state) => state.permissions[toolCallId])
  const respond = useCallback(
    (id: string, decision: PermissionResponse) => respondChatPermission(id, decision, sessionId),
    [sessionId],
  )
  if (!ask) return null
  return <PermissionCard ask={ask} onRespond={respond} />
}

export function OrphanPermissions({
  sessionId,
  messages,
}: {
  sessionId: string
  messages: readonly ProjectedMessage[]
}) {
  const lane = useChatSourceOf(sessionId, (state) => state.permissions)
  const orphans = useMemo(() => orphanAsksOf(lane, messages), [lane, messages])
  const respond = useCallback(
    (id: string, decision: PermissionResponse) => respondChatPermission(id, decision, sessionId),
    [sessionId],
  )
  if (orphans.length === 0) return null
  return (
    <div className={cardStyles.orphans} data-permission-orphans="">
      {orphans.map((ask) => (
        <PermissionCard key={ask.toolCallId} ask={ask} onRespond={respond} />
      ))}
    </div>
  )
}

const NONE: readonly PermissionAsk[] = Object.freeze([])

export function orphanAsksOf(
  lane: Readonly<Record<string, PermissionAsk>>,
  messages: readonly ProjectedMessage[],
): readonly PermissionAsk[] {
  const asks = Object.values(lane)
  if (asks.length === 0) return NONE
  const known = new Set<string>()
  const walkSteps = (steps: ProjectedMessage['steps']) => {
    for (const step of steps ?? []) {
      if (step.toolCallId) known.add(step.toolCallId)
      if (step.toolCall?.id) known.add(step.toolCall.id)
      walkSteps(step.childSteps)
    }
  }
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) known.add(call.id)
    walkSteps(message.steps)
  }
  const orphans = asks.filter((ask) => !known.has(ask.toolCallId))
  return orphans.length === 0 ? NONE : orphans
}
