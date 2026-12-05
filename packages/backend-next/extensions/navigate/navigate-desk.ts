import { ContractError } from '@onething/contract/contract-define'
import { NAVIGATE_TIMEOUT_MS, type NavigateCurrent, type NavigateReply } from '@onething/contract/navigate'

/**
 * **壳的在线表 + 一次往返的等待**(判词在 `@onething/contract/navigate` 的文件头)。
 *
 * 状态只有两样,都**不落盘**:
 *  · `clients`:哪几台壳报到过、各自最近一次报的「在看哪一格」;
 *  · `pending`:`back` / `forward` 等回执的那几条,每条带一个到点就作废的计时器。
 *
 * 它不认识任何内容种类,也不碰壳里的树 —— `facts` 是壳说完就算的缓存,`report`
 * 是壳自己说的话;这里只做「转交 + 等 + 认得三种收场」。
 */

export type NavigateGoal = 'back' | 'forward'

interface Client {
  readonly name: string
  readonly capabilities: readonly string[]
  current: NavigateCurrent | null
  online: boolean
  lastSeenAt: number
}

type Settled =
  | { readonly kind: 'reply'; readonly reply: NavigateReply }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'gone' }

interface Pending {
  readonly clientId: string
  settle(value: Settled): void
  cancel(): void
}

/**
 * 时钟与日志各要的那两口 —— **结构类型**,不从核心包 import 它们(扩展只许引
 * `@onething/backend-next/extension` 与契约;`extension:gate` 盯着这一条)。
 * `api.clock` / `api.log` 原样传进来即满足。
 */
interface Clock {
  now(): number
  setTimeout(callback: () => void, ms: number): () => void
}

interface Logger {
  warn(message: string, fields?: Record<string, unknown>): void
}

export interface NavigateDeskOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly emit: (name: string, payload: unknown) => void
  /** 测试用;缺省 `NAVIGATE_TIMEOUT_MS`。 */
  readonly timeoutMs?: number
}

export class NavigateDesk {
  private readonly clients = new Map<string, Client>()
  private readonly pending = new Map<string, Pending>()
  private readonly timeoutMs: number
  private seq = 0

  constructor(private readonly options: NavigateDeskOptions) {
    this.timeoutMs = options.timeoutMs ?? NAVIGATE_TIMEOUT_MS
  }

  hello(input: { clientId: string; name: string; capabilities: readonly string[] }): { online: number } {
    const previous = this.clients.get(input.clientId)
    const at = this.options.clock.now()
    this.clients.set(input.clientId, {
      name: input.name,
      capabilities: input.capabilities,
      /* 换了地址再报到的那一次:上一次报的 facts 仍旧有效(树没变)。 */
      current: previous?.current ?? null,
      online: true,
      lastSeenAt: at,
    })
    this.options.emit('navigate.client', { clientId: input.clientId, online: true, at })
    return { online: this.online().length }
  }

  /**
   * 壳走了。它名下还等着的请求**当场**以 `gone` 收场(发起的人拿到
   * NAVIGATE_NO_SHELL),不让它们干等到超时 —— 「壳没了」与「壳卡住了」是两件事。
   */
  bye(input: { clientId: string }): { ok: true } {
    const client = this.clients.get(input.clientId)
    if (!client || !client.online) return { ok: true }
    client.online = false
    this.options.emit('navigate.client', { clientId: input.clientId, online: false, at: this.options.clock.now() })
    for (const [requestId, pending] of this.pending) {
      if (pending.clientId !== input.clientId) continue
      this.pending.delete(requestId)
      pending.cancel()
      pending.settle({ kind: 'gone' })
    }
    return { ok: true }
  }

  /** 壳报「此刻在看哪一格」。没报到过的 clientId 也收(壳拆装和 facts 可能错开一拍)。 */
  facts(input: NavigateCurrent): { ok: true } {
    const at = this.options.clock.now()
    const client = this.clients.get(input.clientId)
    if (client) {
      client.current = input
      client.lastSeenAt = at
    } else {
      this.clients.set(input.clientId, { name: '', capabilities: [], current: input, online: true, lastSeenAt: at })
    }
    this.options.emit('navigate.facts', input)
    return { ok: true }
  }

  report(input: {
    clientId: string
    requestId: string
    outcome: NavigateReply['outcome']
    reason: string | null
    detail: string | null
    target: string | null
  }): { accepted: boolean } {
    const pending = this.pending.get(input.requestId)
    if (!pending || pending.clientId !== input.clientId) {
      /* 超时之后才到的、重复的、张冠李戴的 —— 都不是错误,只是没有人在等了。 */
      this.options.log.warn('navigate: 不认识的回执', { clientId: input.clientId, requestId: input.requestId })
      return { accepted: false }
    }
    this.pending.delete(input.requestId)
    pending.cancel()
    pending.settle({
      kind: 'reply',
      reply: { outcome: input.outcome, reason: input.reason, detail: input.detail, target: input.target },
    })
    return { accepted: true }
  }

  /**
   * 请那台壳退 / 前一格,等它答。三种失败各有名字:
   *  · 没有壳 / 那台壳已 bye → NAVIGATE_NO_SHELL(不是「没有」,是「屏幕不在」);
   *  · 不止一台且没点名 → NAVIGATE_AMBIGUOUS;
   *  · 到点没回执 → NAVIGATE_TIMEOUT。
   */
  async ask(goal: NavigateGoal, clientId?: string): Promise<{ requestId: string } & NavigateReply> {
    const target = this.pick(clientId)
    const requestId = `nav-${++this.seq}`
    const settled = await new Promise<Settled>((resolve) => {
      const cancel = this.options.clock.setTimeout(() => {
        if (!this.pending.delete(requestId)) return
        resolve({ kind: 'timeout' })
      }, this.timeoutMs)
      this.pending.set(requestId, { clientId: target, settle: resolve, cancel })
      this.options.emit('navigate.requested', { requestId, clientId: target, goal })
    })
    if (settled.kind === 'timeout') {
      throw new ContractError('NAVIGATE_TIMEOUT', `壳 ${target} 没在 ${this.timeoutMs}ms 内回执`)
    }
    if (settled.kind === 'gone') {
      throw new ContractError('NAVIGATE_NO_SHELL', `壳 ${target} 在回执之前断开了`)
    }
    return { requestId, ...settled.reply }
  }

  current(clientId?: string): NavigateCurrent {
    const target = this.pick(clientId)
    const current = this.clients.get(target)?.current
    if (!current) throw new ContractError('NO_SUCH_CLIENT', `壳 ${target} 还没报过它在看哪一格`)
    return current
  }

  list(): Array<{ clientId: string; name: string; capabilities: readonly string[]; online: boolean; lastSeenAt: number }> {
    return [...this.clients.entries()].map(([clientId, client]) => ({
      clientId,
      name: client.name,
      capabilities: client.capabilities,
      online: client.online,
      lastSeenAt: client.lastSeenAt,
    }))
  }

  /** 后端收尾:等着的全部以 `gone` 收场,计时器清掉。 */
  dispose(): void {
    for (const [requestId, pending] of this.pending) {
      this.pending.delete(requestId)
      pending.cancel()
      pending.settle({ kind: 'gone' })
    }
  }

  private online(): string[] {
    return [...this.clients.entries()].filter(([, client]) => client.online).map(([clientId]) => clientId)
  }

  private pick(clientId?: string): string {
    if (clientId !== undefined) {
      const client = this.clients.get(clientId)
      if (!client) throw new ContractError('NO_SUCH_CLIENT', `没有这台壳:${clientId}`)
      if (!client.online) throw new ContractError('NAVIGATE_NO_SHELL', `壳 ${clientId} 已经 bye 了`)
      return clientId
    }
    const online = this.online()
    if (online.length === 0) throw new ContractError('NAVIGATE_NO_SHELL', '没有壳连着:back / forward 操作的是那台开着的壳,不是磁盘')
    if (online.length > 1) throw new ContractError('NAVIGATE_AMBIGUOUS', `连着 ${online.length} 台壳,要指定 clientId`)
    return online[0]
  }
}
