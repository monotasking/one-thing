import { useEffect } from 'react'
import { useChatSourceOf } from '../../data/chat-source'

export function PermissionWatch({
  sessionId,
  callIds,
  onPending,
}: {
  sessionId: string
  callIds: readonly string[]
  onPending: (pending: boolean) => void
}) {
  const pending = useChatSourceOf(sessionId, (state) =>
    callIds.some((id) => {
      const ask = state.permissions[id]
      return ask !== undefined && !ask.answered
    }),
  )
  useEffect(() => {
    onPending(pending)
  }, [pending, onPending])
  return null
}
