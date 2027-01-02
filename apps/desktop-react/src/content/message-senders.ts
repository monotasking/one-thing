import type { ComponentType } from 'react'

export interface MessageSenderProps {
  readonly sessionId: string
  readonly senderId?: string
}

export interface MessageSenderKind {
  readonly available: () => boolean
  readonly Component: ComponentType<MessageSenderProps>
  readonly Open: ComponentType<MessageSenderProps>
}

const slot: { current?: MessageSenderKind } = {}

export function registerMessageSender(kind: MessageSenderKind): () => void {
  slot.current = kind
  return () => {
    if (slot.current === kind) slot.current = undefined
  }
}

export function messageSender(): MessageSenderKind | undefined {
  return slot.current?.available() ? slot.current : undefined
}

export function sentBody(text: string): string {
  return text.replace(/^\[#[^\n]*\](?:\n|$)/, '').trim()
}

export function sentState(text: string): string | undefined {
  return /^\[#.+?」(.+);它没有写回复\]$/.exec(text.trim())?.[1]
}

export function isFailedSent(text: string): boolean {
  return sentState(text)?.startsWith('出错停下了') === true
}
