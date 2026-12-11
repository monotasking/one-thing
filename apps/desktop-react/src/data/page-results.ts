import type { ProjectedMessage } from './chat-view-types'


export type PageResultSlot = 'result' | 'text' | 'partial'

export interface PageResultReference {
  readonly toolCallId: string
  readonly slot: PageResultSlot
  readonly bytes: number
  readonly hash: string
  readonly preview?: string
}

export interface ChatToolResultRef {
  readonly '@toolResult': PageResultReference
}

export type PageResultEntry =
  | { readonly kind: 'inline'; readonly value: unknown }
  | ({ readonly kind: 'reference' } & PageResultReference)

export interface SessionTailPage {
  readonly messages: readonly unknown[]
  readonly results?: Record<string, PageResultEntry>
  readonly hasMoreBefore: boolean
  readonly nextBefore?: string
  readonly watermark: number
  readonly activeMessageId?: string
}

export function asToolResultRef(value: unknown): PageResultReference | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const ref = (value as Record<string, unknown>)['@toolResult']
  if (typeof ref !== 'object' || ref === null) return undefined
  const row = ref as Record<string, unknown>
  return typeof row.toolCallId === 'string' ? (ref as PageResultReference) : undefined
}

export function pageResultKey(ref: Pick<PageResultReference, 'toolCallId' | 'slot'>): string {
  return ref.slot === 'result' ? ref.toolCallId : `${ref.toolCallId}#${ref.slot}`
}

function pageRefKeyOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const key = (value as Record<string, unknown>)['@pageResult']
  return typeof key === 'string' ? key : undefined
}

export function rehangPageResults(
  messages: readonly unknown[],
  results: Record<string, PageResultEntry> | undefined,
  bodies?: ReadonlyMap<string, unknown>,
): ProjectedMessage[] {
  const hung = new Map<string, unknown>()
  const valueFor = (key: string): unknown => {
    if (hung.has(key)) return hung.get(key)
    const entry = results?.[key]
    let value: unknown
    if (bodies?.has(key)) value = bodies.get(key)
    else if (!entry) value = undefined
    else if (entry.kind === 'inline') value = entry.value
    else {
      const { kind: _kind, ...ref } = entry
      value = { '@toolResult': ref } satisfies ChatToolResultRef
    }
    hung.set(key, value)
    return value
  }
  return mapResultSlots(messages, value => {
    const key = pageRefKeyOf(value)
    return key === undefined ? value : valueFor(key)
  }) as ProjectedMessage[]
}

export function applyToolResultBody(
  messages: readonly ProjectedMessage[],
  key: string,
  body: unknown,
): ProjectedMessage[] {
  return mapResultSlots(messages, value => {
    const ref = asToolResultRef(value)
    return ref && pageResultKey(ref) === key ? body : value
  }) as ProjectedMessage[]
}

function mapResultSlots(
  messages: readonly unknown[],
  fn: (value: unknown) => unknown,
): unknown[] {
  const mapCall = (call: unknown): unknown => {
    if (!isRecord(call) || call.result === undefined) return call
    const next = fn(call.result)
    return next === call.result ? call : { ...call, result: next }
  }

  const mapStep = (step: unknown): unknown => {
    if (!isRecord(step)) return step
    let next: Record<string, unknown> = step
    const call = mapCall(step.toolCall)
    if (call !== step.toolCall) next = { ...next, toolCall: call }
    if (step.result !== undefined) {
      const result = fn(step.result)
      if (result !== step.result) next = { ...next, result }
    }
    if (step.partialResult !== undefined) {
      const partial = fn(step.partialResult)
      if (partial !== step.partialResult) next = { ...next, partialResult: partial }
    }
    if (Array.isArray(step.childSteps)) {
      const kids = step.childSteps.map(mapStep)
      if (kids.some((kid, index) => kid !== (step.childSteps as unknown[])[index])) {
        next = { ...next, childSteps: kids }
      }
    }
    return next
  }

  return messages.map(message => {
    if (!isRecord(message)) return message
    let next: Record<string, unknown> = message
    if (Array.isArray(message.toolCalls)) {
      const calls = message.toolCalls.map(mapCall)
      if (calls.some((call, index) => call !== (message.toolCalls as unknown[])[index])) {
        next = { ...next, toolCalls: calls }
      }
    }
    if (Array.isArray(message.steps)) {
      const steps = message.steps.map(mapStep)
      if (steps.some((step, index) => step !== (message.steps as unknown[])[index])) {
        next = { ...next, steps }
      }
    }
    return next
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
