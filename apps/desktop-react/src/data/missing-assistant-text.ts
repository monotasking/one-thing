interface TextPart {
  type?: string
  content?: string
  turnIndex?: number
}

interface TextMessage {
  role: string
  content?: string
  steps?: readonly {
    turnIndex?: number
    toolCallId?: string
    toolCall?: { id?: string; status?: string }
    status?: string
  }[]
  toolCalls?: readonly { id?: string; status?: string }[]
}

export function missingAssistantText(
  message: TextMessage,
  parts: readonly TextPart[],
  liveTurns: readonly { turnIndex?: number }[] = [],
  knownTextTurn?: number,
): { type: 'text'; content: string; turnIndex: number } | undefined {
  if (message.role !== 'assistant') return
  const drawn = parts.filter(part => part.type === 'text').map(part => part.content ?? '').join('')
  const content = message.content ?? ''
  if (content.length <= drawn.length || !content.startsWith(drawn)) return
  const steps = message.steps ?? []
  const lastToolTurn = Math.max(-1, ...steps.map(step => step.turnIndex ?? 0))
  const interrupted = steps.some(step => {
    if ((step.turnIndex ?? 0) !== lastToolTurn) return false
    const id = step.toolCallId ?? step.toolCall?.id
    const status = (id ? message.toolCalls?.find(call => call.id === id)?.status : undefined)
      ?? step.toolCall?.status ?? step.status
    return status === 'cancelled' || status === 'canceled' || status === 'aborted'
  })
  const turnIndex = knownTextTurn ?? Math.max(0,
    ...parts.map(part => part.turnIndex ?? 0),
    lastToolTurn + (interrupted ? 0 : 1),
    ...liveTurns.map(part => part.turnIndex ?? 0),
  )
  return { type: 'text', content: content.slice(drawn.length), turnIndex }
}
