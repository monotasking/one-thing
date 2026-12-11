import type { ChatBackend, ChatRegistryHooks, ChatRoster, ChatSource } from '../chat-backend'
import { createNextChatMachine, type NextChatMachine, type NextChatMachineDeps } from './chat-machine-next'
import { nextStream, type NextStream } from './next-stream'

export class NextChatBackend implements ChatBackend {
  readonly #machines = new WeakMap<ChatSource, NextChatMachine>()
  readonly #stream: () => NextStream
  readonly #machineDeps: NextChatMachineDeps
  #roster: ChatRoster | undefined
  #unsubscribe: (() => void) | undefined
  #subscribing: Promise<void> | undefined
  readonly #catchUpQueue: NextChatMachine[] = []
  #draining = false

  constructor(options: { stream?: () => NextStream; machine?: NextChatMachineDeps } = {}) {
    this.#stream = options.stream ?? nextStream
    this.#machineDeps = options.machine ?? {}
  }

  createMachine(sessionId: string, registry: ChatRegistryHooks): ChatSource {
    const machine = createNextChatMachine(sessionId, registry, this.#machineDeps)
    this.#machines.set(machine, machine)
    return machine
  }

  attach(roster: ChatRoster): Promise<void> {
    this.#roster = roster
    this.#subscribing ??= this.#subscribe()
    return this.#subscribing
  }

  detach(): void {
    this.#unsubscribe?.()
    this.#unsubscribe = undefined
    this.#subscribing = undefined
    this.#catchUpQueue.length = 0
  }

  async #subscribe(): Promise<void> {
    const stream = this.#stream()
    const offRecord = stream.onRecord((sessionId, record) => this.#find(sessionId)?.handleRecord(record))
    const offChunk = stream.onSignal('part.chunk', (payload) => {
      const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId
      if (typeof sessionId === 'string') this.#find(sessionId)?.handleChunk(payload)
    })
    const offToolOutput = stream.onSignal('tool.output', (payload) => {
      const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId
      if (typeof sessionId === 'string') this.#find(sessionId)?.handleToolOutput(payload)
    })
    const offReady = stream.onReady(({ first }) => {
      if (!first) this.#catchUpAll()
    })
    this.#unsubscribe = () => {
      offRecord()
      offChunk()
      offToolOutput()
      offReady()
    }
    await stream.ready()
  }

  #catchUpAll(): void {
    const roster = this.#roster
    if (!roster) return
    const present = new Set(roster.present())
    for (const source of roster.live()) {
      const machine = this.#machines.get(source)
      if (!machine) continue
      if (present.has(source)) void machine.handleReconnect()
      else if (machine.deferCatchUp() && !this.#catchUpQueue.includes(machine)) this.#catchUpQueue.push(machine)
    }
    void this.#drain()
  }

  async #drain(): Promise<void> {
    if (this.#draining) return
    this.#draining = true
    try {
      for (let machine = this.#catchUpQueue.shift(); machine; machine = this.#catchUpQueue.shift()) {
        await machine.runDeferredCatchUp().catch(() => undefined)
      }
    } finally {
      this.#draining = false
    }
  }

  #find(sessionId: string): NextChatMachine | undefined {
    const source = this.#roster?.find(sessionId)
    return source && this.#machines.get(source)
  }
}
