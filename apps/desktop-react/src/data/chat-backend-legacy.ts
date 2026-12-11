import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionStreamPayload } from '@shared/events/envelope'
import type { ChatBackend, ChatRegistryHooks, ChatRoster, ChatSource } from './chat-backend'
import { createChatSource, type LegacyChatMachine } from './chat-machine-legacy'
import { chatPort } from './chat-port'


const machines = new WeakMap<ChatSource, LegacyChatMachine>()

let roster: ChatRoster | undefined

let unsubEvent: (() => void) | undefined
let unsubReconnect: (() => void) | undefined
let unsubStream: (() => void) | undefined
let subscribing: Promise<void> | undefined

function createMachine(sessionId: string, registry: ChatRegistryHooks): ChatSource {
  const machine = createChatSource(sessionId, registry)
  machines.set(machine, machine)
  return machine
}

function attach(next: ChatRoster): Promise<void> {
  roster = next
  subscribing ??= (async () => {
    const port = await chatPort()
    await port.ready()
    if (unsubEvent) return
    unsubEvent = port.onSessionEvent(dispatchSessionEvent)
    unsubStream = port.onSessionStream(dispatchSessionStream)
    unsubReconnect = port.onReconnect?.(() => {
      for (const source of roster?.live() ?? []) machines.get(source)?.handleReconnect()
    })
  })()
  return subscribing
}

function find(id: string): LegacyChatMachine | undefined {
  const source = roster?.find(id)
  return source && machines.get(source)
}

function dispatchSessionEvent(envelope: SessionEventEnvelope): void {
  find(envelope.sessionId)?.handleEvent(envelope)
}

function dispatchSessionStream(payload: SessionStreamPayload): void {
  find(payload.sessionId)?.handleStream(payload)
}

function unsubscribeAll(): void {
  unsubEvent?.()
  unsubStream?.()
  unsubReconnect?.()
  unsubEvent = undefined
  unsubStream = undefined
  unsubReconnect = undefined
  subscribing = undefined
}

export const legacyChatBackend: ChatBackend = {
  createMachine,
  attach,
  detach: unsubscribeAll,
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => unsubscribeAll())
}
