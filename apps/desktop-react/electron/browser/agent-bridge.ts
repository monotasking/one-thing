/**
 * agent 浏览器在桌面主进程这一侧的应答方(新后端的 `browser` 扩展,契约 `@onething/contract/browser`)。
 *
 * 主进程以一台客户端的身份连 backend-next:`hello` 报到、订 `GET /api/stream` 上的 `browser.requested`,
 * 在 agent 身份(分区 `persist:browser-agent`)的标签页上做完一步,再 `report` 回执。流断了就隔一会儿重连、重新报到。
 * 只认 agent 身份的标签页:用户自己那几格,agent 既看不到也碰不到。
 *
 * 零 electron import:标签页的操作经 `AgentTabOps` 注入(真实现在 `index.ts`),后端经 `AgentBridgeLink` 注入
 * (真实现是 `./agent-link.ts`),所以收发与判词在 vitest 里量得到。
 */

import { AGENT_SCROLL_SETTLE_MS, READ_PAGE_SCRIPT, pageFrom, scrollScript, type BrowserPage } from './agent-page.js'
import type { AgentStreamFrame } from './agent-link.js'

/** agent 身份的名字。正本是 `packages/contract/browser.ts` 的 `BROWSER_AGENT_PROFILE`(旧世界不引新世界,所以抄一份)。 */
export const BROWSER_AGENT_PROFILE = 'agent'

/** 下面三个形状逐格对着 `packages/contract/browser.ts`(`browserTabSchema` / `browserRequestSchema` / `browserReplySchema`)。 */
export interface BrowserTab {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
}

export interface BrowserRequest {
  readonly requestId: string
  readonly clientId: string
  readonly sessionId: string
  readonly op: 'tabs' | 'open' | 'navigate' | 'back' | 'read' | 'scroll' | 'screenshot' | 'handoff' | 'close'
  readonly tabId: string | null
  readonly url: string | null
  readonly direction: 'down' | 'up' | null
}

export interface BrowserReply {
  readonly tab: BrowserTab | null
  readonly tabs: BrowserTab[] | null
  readonly page: BrowserPage | null
  readonly image: string | null
  readonly problem: string | null
}

export const AGENT_LOAD_WAIT_MS = 20_000
export const AGENT_LOAD_POLL_MS = 200
export const AGENT_LOAD_GRACE_MS = 300
export const AGENT_RECONNECT_MS: readonly number[] = [500, 1_000, 2_000, 4_000, 8_000]

export interface AgentTabFacts {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly profile: string
  readonly error?: string
}

export interface AgentTabOps {
  list(): AgentTabFacts[]
  get(tabId: string): AgentTabFacts | undefined
  open(url: string, profile: string): AgentTabFacts
  navigate(tabId: string, url: string): void
  back(tabId: string): void
  close(tabId: string): void
  activate(tabId: string): void
  materialize(tabId: string): void
  evaluate(tabId: string, code: string): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }>
  capture(tabId: string): Promise<string | undefined>
}

export interface AgentBridgeLink {
  call(contractId: string, name: string, input: unknown): Promise<unknown>
  stream(options: { signal?: AbortSignal }): AsyncGenerator<AgentStreamFrame>
}

export interface AgentBridgeLog {
  info(message: string, fields?: Record<string, unknown>): void
  warn(message: string, fields?: Record<string, unknown>, error?: unknown): void
}

export interface AgentBridgeDeps {
  readonly link: AgentBridgeLink
  readonly ops: AgentTabOps
  readonly log: AgentBridgeLog
  readonly clientId: string
  readonly name?: string
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

type Problem = 'no-tab' | 'blocked' | 'load-failed' | 'timeout' | 'no-view'

class AgentProblem extends Error {
  constructor(readonly problem: Problem) {
    super(problem)
  }
}

const EMPTY_REPLY: BrowserReply = { tab: null, tabs: null, page: null, image: null, problem: null }

const realSleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

export class AgentBrowserBridge {
  readonly #deps: AgentBridgeDeps
  readonly #sleep: (ms: number) => Promise<void>
  readonly #now: () => number
  #abort: AbortController | undefined
  #stopped = false
  #queue: Promise<void> = Promise.resolve()

  constructor(deps: AgentBridgeDeps) {
    this.#deps = deps
    this.#sleep = deps.sleep ?? realSleep
    this.#now = deps.now ?? Date.now
  }

  start(): void {
    void this.#loop()
  }

  async stop(): Promise<void> {
    if (this.#stopped) return
    this.#stopped = true
    this.#abort?.abort()
    await this.#deps.link.call('browser', 'bye', { clientId: this.#deps.clientId }).catch(() => undefined)
  }

  async #loop(): Promise<void> {
    let attempt = 0
    while (!this.#stopped) {
      const abort = new AbortController()
      this.#abort = abort
      try {
        await this.#deps.link.call('browser', 'hello', { clientId: this.#deps.clientId, name: this.#deps.name ?? 'desktop' })
        attempt = 0
        for await (const frame of this.#deps.link.stream({ signal: abort.signal })) {
          if (this.#stopped) return
          if (frame.kind === 'ready') {
            await this.#deps.link.call('browser', 'hello', { clientId: this.#deps.clientId, name: this.#deps.name ?? 'desktop' })
            continue
          }
          if (frame.kind !== 'signal' || frame.name !== 'browser.requested') continue
          const request = frame.payload as BrowserRequest
          if (request.clientId !== this.#deps.clientId) continue
          this.#queue = this.#queue.then(() => this.#answer(request))
        }
      } catch (error) {
        if (this.#stopped) return
        this.#deps.log.warn('agent browser stream dropped', { attempt }, error)
      }
      const wait = AGENT_RECONNECT_MS[Math.min(attempt, AGENT_RECONNECT_MS.length - 1)] ?? 8_000
      attempt += 1
      await this.#sleep(wait)
    }
  }

  async #answer(request: BrowserRequest): Promise<void> {
    let reply: BrowserReply
    try {
      reply = await this.handle(request)
    } catch (error) {
      reply = { ...EMPTY_REPLY, problem: error instanceof AgentProblem ? error.problem : 'load-failed' }
      if (!(error instanceof AgentProblem)) this.#deps.log.warn('agent browser step failed', { op: request.op }, error)
    }
    await this.#deps.link.call('browser', 'report', { clientId: this.#deps.clientId, requestId: request.requestId, ...reply }).catch((error: unknown) => {
      this.#deps.log.warn('agent browser report failed', { requestId: request.requestId }, error)
    })
  }

  async handle(request: BrowserRequest): Promise<BrowserReply> {
    const { ops } = this.#deps
    switch (request.op) {
      case 'tabs':
        return { ...EMPTY_REPLY, tabs: ops.list().filter(isAgentTab).map(tabOf) }
      case 'open': {
        const opened = ops.open(request.url ?? 'about:blank', BROWSER_AGENT_PROFILE)
        ops.activate(opened.id)
        return this.#loaded(opened.id)
      }
      case 'navigate': {
        const tabId = this.#agentTab(request.tabId).id
        ops.navigate(tabId, request.url ?? '')
        ops.activate(tabId)
        return this.#loaded(tabId)
      }
      case 'back': {
        const tabId = this.#agentTab(request.tabId).id
        ops.back(tabId)
        return this.#loaded(tabId)
      }
      case 'read': {
        const tabId = this.#agentTab(request.tabId).id
        return this.#loaded(tabId)
      }
      case 'scroll': {
        const tabId = this.#agentTab(request.tabId).id
        const scrolled = await ops.evaluate(tabId, scrollScript(request.direction ?? 'down'))
        if (!scrolled.ok) throw new AgentProblem('no-view')
        await this.#sleep(AGENT_SCROLL_SETTLE_MS)
        return { ...EMPTY_REPLY, tab: tabOf(this.#agentTab(tabId)), page: await this.#page(tabId) }
      }
      case 'screenshot': {
        const tabId = this.#agentTab(request.tabId).id
        const image = await ops.capture(tabId)
        return { ...EMPTY_REPLY, tab: tabOf(this.#agentTab(tabId)), image: image ?? null }
      }
      case 'handoff': {
        const tab = this.#agentTab(request.tabId)
        ops.activate(tab.id)
        return { ...EMPTY_REPLY, tab: tabOf(tab) }
      }
      case 'close': {
        const tab = this.#agentTab(request.tabId)
        ops.close(tab.id)
        return { ...EMPTY_REPLY, tab: tabOf(tab) }
      }
    }
  }

  #agentTab(tabId: string | null): AgentTabFacts {
    const tab = tabId === null ? undefined : this.#deps.ops.get(tabId)
    if (!tab || !isAgentTab(tab)) throw new AgentProblem('no-tab')
    return tab
  }

  async #loaded(tabId: string): Promise<BrowserReply> {
    this.#deps.ops.materialize(tabId)
    await this.#sleep(AGENT_LOAD_GRACE_MS)
    const deadline = this.#now() + AGENT_LOAD_WAIT_MS
    let tab = this.#agentTab(tabId)
    while (tab.loading && this.#now() < deadline) {
      await this.#sleep(AGENT_LOAD_POLL_MS)
      tab = this.#agentTab(tabId)
    }
    if (tab.error !== undefined) throw new AgentProblem(tab.error.startsWith('Blocked navigation') ? 'blocked' : 'load-failed')
    const page = await this.#page(tabId).catch((error: unknown) => {
      if (tab.loading && error instanceof AgentProblem) throw new AgentProblem('timeout')
      throw error
    })
    return { ...EMPTY_REPLY, tab: tabOf(this.#agentTab(tabId)), page }
  }

  async #page(tabId: string): Promise<NonNullable<BrowserReply['page']>> {
    const read = await this.#deps.ops.evaluate(tabId, READ_PAGE_SCRIPT)
    if (!read.ok) throw new AgentProblem('no-view')
    const page = pageFrom(read.value)
    if (page === null) throw new AgentProblem('no-view')
    return page
  }
}

function isAgentTab(tab: AgentTabFacts): boolean {
  return tab.profile === BROWSER_AGENT_PROFILE
}

function tabOf(tab: AgentTabFacts): BrowserTab {
  return { id: tab.id, url: tab.url, title: tab.title, loading: tab.loading }
}
