import type { ChatBackend, ChatRegistryHooks, ChatRoster, ChatSource } from '../chat-backend'
import { createNextChatMachine, type NextChatMachine, type NextChatMachineDeps } from './chat-machine-next'
import { nextStream, type NextStream } from './next-stream'

/**
 * **新后端那一套聊天实现**(S4-b 笔 2;接缝 `ChatBackend` 在 `../chat-backend.ts`)。
 *
 * 两件事,与旧实现(`../chat-backend-legacy.ts`)一一对得上:
 *  · 造机器 —— `chat-machine-next.ts` 的 `createNextChatMachine`;
 *  · 分推送 —— 全局流(`next-stream.ts`)上的账本记录按 `sessionId`、`part.chunk` 按载荷里的
 *    `sessionId` 分给收件人表上那一台;流断过又接上时,让活着的每一台核对一次。订阅**这一套只有一份**,
 *    第一台机器起底时才订、幂等;只喂这里造的机器(收件人表交来的是 `ChatSource`,经 `machines` 那张表
 *    拿带进料口的那一面 —— 就是同一个对象)。
 *
 * 流本身不归这里:它是全壳那一条(会话列表也挂在上面),这里退订只退自己的那几个订阅者。
 */
export class NextChatBackend implements ChatBackend {
  readonly #machines = new WeakMap<ChatSource, NextChatMachine>()
  readonly #stream: () => NextStream
  readonly #machineDeps: NextChatMachineDeps
  #roster: ChatRoster | undefined
  #unsubscribe: (() => void) | undefined
  #subscribing: Promise<void> | undefined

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
  }

  async #subscribe(): Promise<void> {
    const stream = this.#stream()
    const offRecord = stream.onRecord((sessionId, record) => this.#find(sessionId)?.handleRecord(record))
    const offChunk = stream.onSignal('part.chunk', (payload) => {
      const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId
      if (typeof sessionId === 'string') this.#find(sessionId)?.handleChunk(payload)
    })
    // `first` = 这条流第一次接上:那时机器还在等 `ready()` 才起底,不用核对。之后每一次都是重连。
    const offReady = stream.onReady(({ first }) => {
      if (first) return
      for (const source of this.#roster?.live() ?? []) this.#machines.get(source)?.handleReconnect()
    })
    this.#unsubscribe = () => {
      offRecord()
      offChunk()
      offReady()
    }
    await stream.ready()
  }

  #find(sessionId: string): NextChatMachine | undefined {
    const source = this.#roster?.find(sessionId)
    return source && this.#machines.get(source)
  }
}
