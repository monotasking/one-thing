import type { ProjectedMessage } from '../data/chat-view-types'
import type { ProjectedToolCall } from './model/segments'
import { messageRefKind } from './message-ref-kinds'

export interface MessageRef {
  readonly key: string
  readonly call: ProjectedToolCall
}

export type MessageRefPlacement = ReadonlyMap<string, readonly MessageRef[]>

const NO_REFS: readonly MessageRef[] = Object.freeze([])
const NOWHERE: MessageRefPlacement = new Map()
const OWN = new WeakMap<ProjectedMessage, readonly MessageRef[]>()

export function isRefCall(call: ProjectedToolCall): boolean {
  return messageRefKind()?.keyOf(call) != null
}

function callsOf(message: ProjectedMessage): ProjectedToolCall[] {
  const calls = new Map<string, ProjectedToolCall>()
  for (const call of message.toolCalls ?? []) calls.set(call.id, call)
  for (const step of message.steps ?? []) {
    const call = step.toolCall as ProjectedToolCall | undefined
    if (call !== undefined && !calls.has(call.id)) calls.set(call.id, call)
  }
  return [...calls.values()]
}

export function ownRefsOf(message: ProjectedMessage): readonly MessageRef[] {
  const kind = messageRefKind()
  if (kind === undefined || message.role !== 'assistant') return NO_REFS
  const cached = OWN.get(message)
  if (cached !== undefined) return cached
  const refs: MessageRef[] = []
  for (const call of callsOf(message)) {
    const key = kind.keyOf(call)
    if (key !== null) refs.push({ key, call })
  }
  const own = refs.length === 0 ? NO_REFS : refs
  OWN.set(message, own)
  return own
}

function sameRefs(a: readonly MessageRef[], b: readonly MessageRef[]): boolean {
  return a.length === b.length && a.every((ref, index) => ref.key === b[index].key && ref.call === b[index].call)
}

export function placeRefs(messages: readonly ProjectedMessage[], previous: MessageRefPlacement = NOWHERE): MessageRefPlacement {
  const placed = new Set<string>()
  const next = new Map<string, readonly MessageRef[]>()
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    const own = ownRefsOf(message)
    if (own.length === 0) continue
    const here = new Map<string, MessageRef>()
    for (const ref of own) if (!placed.has(ref.key) && !here.has(ref.key)) here.set(ref.key, ref)
    if (here.size === 0) continue
    for (const key of here.keys()) placed.add(key)
    const refs = [...here.values()]
    const before = previous.get(message.id)
    next.set(message.id, before !== undefined && sameRefs(before, refs) ? before : refs)
  }
  return next.size === 0 ? NOWHERE : next
}

export function placedKeys(placement: MessageRefPlacement): ReadonlySet<string> {
  return new Set([...placement.values()].flatMap((refs) => refs.map(({ key }) => key)))
}

export function isSentIntoRef(keys: ReadonlySet<string>, senderId: string, text: string): boolean {
  if (keys.has(senderId)) return true
  const key = messageRefKind()?.keyOfSent?.(text) ?? null
  return key !== null && keys.has(key)
}
