import { synthesizeCoreToolAnchors } from '@shared/session/render-anchors'
import type { ProjectedMessage } from '../../data/chat-view-types'
import { missingAssistantText } from '../../data/missing-assistant-text'
import type { BlobRef, ProjectedToolCall } from '../model/segments'


export type AnchoredNode =
  | { node: 'text'; text: string }
  | { node: 'reasoning'; text: string; placement: 'top' | 'inline' }
  | { node: 'image'; blob: BlobRef }
  | { node: 'tool'; call: ProjectedToolCall; turnIndex?: number }

interface AnchorPart {
  type: string
  turnIndex?: number
  content?: string
  blob?: BlobRef
  toolCalls?: readonly ProjectedToolCall[]
}

type StepLike = NonNullable<ProjectedMessage['steps']>[number]

export function anchorMessage(message: ProjectedMessage): AnchoredNode[] {
  const nodes: AnchoredNode[] = []
  const callById = new Map<string, ProjectedToolCall>()
  for (const call of message.toolCalls ?? []) callById.set(call.id, call)

  if (message.reasoning) {
    nodes.push({ node: 'reasoning', text: message.reasoning, placement: 'top' })
  }

  const claimed = new Set<string>()
  let pendingText = ''
  const flushText = () => {
    if (!pendingText) return
    nodes.push({ node: 'text', text: pendingText })
    pendingText = ''
  }
  const pushCall = (call: ProjectedToolCall | undefined, turnIndex?: number) => {
    if (!call || claimed.has(call.id)) return
    claimed.add(call.id)
    flushText()
    nodes.push({ node: 'tool', call, ...(turnIndex !== undefined ? { turnIndex } : {}) })
  }

  for (const part of anchoredParts(message)) {
    switch (part.type) {
      case 'text':
        pendingText += part.content ?? ''
        break
      case 'reasoning':
        if (part.content) {
          flushText()
          nodes.push({ node: 'reasoning', text: part.content, placement: 'inline' })
        }
        break
      case 'image':
        if (part.blob) {
          flushText()
          nodes.push({ node: 'image', blob: part.blob })
        }
        break
      case 'data-steps':
        for (const step of stepsForTurn(message, part.turnIndex)) pushCall(callOfStep(step, callById), part.turnIndex)
        break
      case 'tool-call':
        for (const call of part.toolCalls ?? []) pushCall(call, part.turnIndex)
        break
    }
  }
  flushText()

  for (const call of message.toolCalls ?? []) pushCall(call)

  return nodes
}

function anchoredParts(message: ProjectedMessage): AnchorPart[] {
  const parts = ((message.contentParts ?? []) as AnchorPart[]).slice()
  const missingText = missingAssistantText(message, parts)
  if (missingText) {
    const anchor = parts.findIndex(part =>
      (part.type === 'data-steps' && (part.turnIndex ?? 0) >= missingText.turnIndex)
      || (part.type === 'tool-call' && (part.turnIndex === undefined || part.turnIndex >= missingText.turnIndex)),
    )
    parts.splice(anchor < 0 ? parts.length : anchor, 0, missingText)
  } else if (parts.length === 0 && message.content) {
    parts.push({ type: 'text', content: message.content })
  }
  return synthesizeCoreToolAnchors<AnchorPart>(parts, message) ?? parts
}

function stepsForTurn(message: ProjectedMessage, turnIndex: number | undefined): StepLike[] {
  const turn = turnIndex ?? 0
  return (message.steps ?? []).filter((step) => (step.turnIndex ?? 0) === turn)
}

function callOfStep(
  step: StepLike,
  callById: ReadonlyMap<string, ProjectedToolCall>,
): ProjectedToolCall | undefined {
  const fromTable = step.toolCallId ? callById.get(step.toolCallId) : undefined
  if (fromTable) return fromTable
  return (step.toolCall as ProjectedToolCall | undefined) ?? undefined
}
