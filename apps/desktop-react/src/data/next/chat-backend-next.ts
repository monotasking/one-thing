import type { ChatBackend, ChatRegistryHooks, ChatRoster, ChatSource } from '../chat-backend'
import { createNextChatMachine, type NextChatMachine, type NextChatMachineDeps } from './chat-machine-next'
import { nextStream, type NextStream } from './next-stream'

/**
 * **新后端那一套聊天实现**(S4-b 笔 2 立,笔 4 加补齐的排队;接缝 `ChatBackend` 在 `../chat-backend.ts`)。
 *
 * 三件事,前两件与旧实现(`../chat-backend-legacy.ts`)一一对得上:
 *  · 造机器 —— `chat-machine-next.ts` 的 `createNextChatMachine`;
 *  · 分推送 —— 全局流(`next-stream.ts`)上的账本记录按 `sessionId`、`part.chunk` 与 `tool.output`(笔 6a)按载荷里的
 *    `sessionId` 分给收件人表上那一台。订阅**这一套只有一份**,第一台机器起底时才订、幂等;只喂这里造的机器
 *    (收件人表交来的是 `ChatSource`,经 `machines` 那张表拿带进料口的那一面 —— 就是同一个对象);
 *  · **流断过又接上了,叫活着的机器补齐**(笔 4,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §3 / §6 笔 4):
 *    在册的(`roster.present()`)当场补;停靠池里的**排队逐台补,同时最多一发** —— 立这条时一发 `ledger({after})` 要
 *    整本读账本(笔 3 量到 50MB 账本上约 250ms,而且占住后端的事件循环),停满 8 台一次打 8 发就是把后端堵两秒;
 *    笔 11 起后端从内存答(大会话约 1ms),排队照留:重连那一刻 8 台同时要补,一台一发仍是对后端最省的那一手。
 *    排到之前被取回来的那台由它自己当场补(`open()`),排到它时当场 resolve。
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
  /** 停靠着、等着补齐的机器(先来先补)。 */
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
    // `first` = 这条流第一次接上:那时机器还在等 `ready()` 才起底,不用补。之后每一次都是重连。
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

  /** 在册的当场补;停靠的先只攒着、排队。 */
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

  /** 逐台补,一台补完(含它的 `inFlight`)才轮下一台。补不上不拦队(那台自己的状态里有那句话)。 */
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
