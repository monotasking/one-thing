import type { ComponentType } from 'react'
import type { ProjectedToolCall } from './model/segments'
import type { MessageRef } from './message-refs'

export interface MessageRefsProps {
  readonly sessionId: string
  readonly refs: readonly MessageRef[]
  readonly streaming: boolean
}

export interface MessageRefKind {
  readonly available: () => boolean
  readonly keyOf: (call: ProjectedToolCall) => string | null
  readonly keyOfSent?: (text: string) => string | null
  readonly useAsksHere?: (sessionId: string, fromSessionId: string | undefined) => boolean
  readonly Component: ComponentType<MessageRefsProps>
}

const slot: { current?: MessageRefKind } = {}

export function registerMessageRefKind(kind: MessageRefKind): () => void {
  slot.current = kind
  return () => {
    if (slot.current === kind) slot.current = undefined
  }
}

export function messageRefKind(): MessageRefKind | undefined {
  return slot.current?.available() ? slot.current : undefined
}
