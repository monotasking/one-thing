import { ContractError } from '@onething/contract/contract-define'
import { BROWSER_TIMEOUT_MS, type BrowserOp, type BrowserReply } from '@onething/contract/browser'

interface Client {
  readonly name: string
  online: boolean
  lastSeenAt: number
}

type Settled =
  | { readonly kind: 'reply'; readonly reply: BrowserReply }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'gone' }

interface Pending {
  readonly clientId: string
  settle(value: Settled): void
  cancel(): void
}

interface Clock {
  now(): number
  setTimeout(callback: () => void, ms: number): () => void
}

interface Logger {
  warn(message: string, fields?: Record<string, unknown>): void
}

export interface BrowserDeskOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly emit: (name: string, payload: unknown) => void
  readonly timeoutMs?: number
}

export interface BrowserAsk {
  readonly sessionId: string
  readonly op: BrowserOp
  readonly tabId?: string
  readonly url?: string
  readonly direction?: 'down' | 'up'
  readonly ref?: string
  readonly text?: string
  readonly replace?: boolean
  readonly submit?: boolean
  readonly keys?: string
  readonly files?: readonly string[]
}

export interface BrowserClientRow {
  readonly clientId: string
  readonly name: string
  readonly online: boolean
  readonly lastSeenAt: number
}

export class BrowserDesk {
  private readonly clients = new Map<string, Client>()
  private readonly pending = new Map<string, Pending>()
  private readonly timeoutMs: number
  private seq = 0

  constructor(private readonly options: BrowserDeskOptions) {
    this.timeoutMs = options.timeoutMs ?? BROWSER_TIMEOUT_MS
  }

  hello(input: { clientId: string; name: string }): { online: number } {
    const at = this.options.clock.now()
    this.clients.set(input.clientId, { name: input.name, online: true, lastSeenAt: at })
    this.options.emit('browser.client', { clientId: input.clientId, online: true, at })
    return { online: this.onlineIds().length }
  }

  bye(input: { clientId: string }): { ok: true } {
    const client = this.clients.get(input.clientId)
    if (!client || !client.online) return { ok: true }
    client.online = false
    this.options.emit('browser.client', { clientId: input.clientId, online: false, at: this.options.clock.now() })
    for (const [requestId, pending] of this.pending) {
      if (pending.clientId !== input.clientId) continue
      this.pending.delete(requestId)
      pending.cancel()
      pending.settle({ kind: 'gone' })
    }
    return { ok: true }
  }

  report(input: { clientId: string; requestId: string } & BrowserReply): { accepted: boolean } {
    const pending = this.pending.get(input.requestId)
    if (!pending || pending.clientId !== input.clientId) {
      this.options.log.warn('browser: unknown report', { clientId: input.clientId, requestId: input.requestId })
      return { accepted: false }
    }
    this.pending.delete(input.requestId)
    pending.cancel()
    pending.settle({ kind: 'reply', reply: { tab: input.tab, element: input.element, tabs: input.tabs, page: input.page, image: input.image, problem: input.problem, ...(input.fetched == null ? {} : { fetched: input.fetched }) } })
    return { accepted: true }
  }

  hasShell(): boolean {
    return this.onlineIds().length > 0
  }

  async ask(request: BrowserAsk): Promise<BrowserReply> {
    const clientId = this.pick()
    const requestId = `browser-${++this.seq}`
    const settled = await new Promise<Settled>((resolve) => {
      const cancel = this.options.clock.setTimeout(() => {
        if (!this.pending.delete(requestId)) return
        resolve({ kind: 'timeout' })
      }, this.timeoutMs)
      this.pending.set(requestId, { clientId, settle: resolve, cancel })
      this.options.emit('browser.requested', {
        requestId,
        clientId,
        sessionId: request.sessionId,
        op: request.op,
        tabId: request.tabId ?? null,
        url: request.url ?? null,
        direction: request.direction ?? null,
        ref: request.ref ?? null,
        text: request.text ?? null,
        replace: request.replace ?? null,
        submit: request.submit ?? null,
        keys: request.keys ?? null,
        files: request.files === undefined ? null : [...request.files],
      })
    })
    if (settled.kind === 'timeout') throw new ContractError('BROWSER_TIMEOUT', `desktop ${clientId} did not report within ${this.timeoutMs}ms`)
    if (settled.kind === 'gone') throw new ContractError('BROWSER_NO_SHELL', `desktop ${clientId} left before reporting`)
    return settled.reply
  }

  list(): BrowserClientRow[] {
    return [...this.clients.entries()].map(([clientId, client]) => ({ clientId, name: client.name, online: client.online, lastSeenAt: client.lastSeenAt }))
  }

  dispose(): void {
    for (const [requestId, pending] of this.pending) {
      this.pending.delete(requestId)
      pending.cancel()
      pending.settle({ kind: 'gone' })
    }
  }

  private onlineIds(): string[] {
    return [...this.clients.entries()].filter(([, client]) => client.online).sort(([, a], [, b]) => b.lastSeenAt - a.lastSeenAt).map(([clientId]) => clientId)
  }

  private pick(): string {
    const [latest] = this.onlineIds()
    if (latest === undefined) throw new ContractError('BROWSER_NO_SHELL', 'no desktop is connected')
    return latest
  }
}
