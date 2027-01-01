/**
 * agent 浏览器的应答方连新后端用的那一条线:命令走 `POST /api/<契约>/<名字>`,信号走 `GET /api/stream`(SSE)。
 *
 * 为什么不直接用 `@onething/client-next`:旧世界(桌面主进程)不引新世界的包(`old-import:gate`,唯一放行的是
 * 渲染层 `src/data/next/**`)。这里只用到两口,照新后端的线上形状手写一份;形状的正本是 `packages/contract/browser.ts`
 * 与 `packages/contract/contract-define.ts` 的 `StreamFrame` / `callPath` / `STREAM_PATH`。
 */

import { EventSourceParserStream } from 'eventsource-parser/stream'
import { Agent, fetch as undiciFetch } from 'undici'

export type AgentStreamFrame =
  | { readonly kind: 'record'; readonly sessionId: string; readonly record: unknown }
  | { readonly kind: 'signal'; readonly name: string; readonly payload: unknown }
  | { readonly kind: 'job'; readonly jobId: string; readonly record: unknown }
  | { readonly kind: 'ready'; readonly pid: number }

export interface AgentLinkAddress {
  readonly baseUrl: string
  readonly token?: string
}

/**
 * 连新后端用的 fetch:**读应答体不设超时**(2027-01-01)。Node 自带的 fetch 读应答体默认 5 分钟没有新字节就掐断
 * (undici 的 `bodyTimeout`),而 `GET /api/stream` 闲着的时候本来就可以很久不来一帧 —— 用户的 shell.jsonl 里
 * 每 5 分钟整一句「agent browser stream dropped」(BodyTimeoutError)就是它。掐断后会重连,但重连那一下之间发来的
 * 浏览器请求没人收,agent 那一步只能等到超时。本机回环连接,不走代理,所以单给它一只不设读超时的连接池。
 */
const streamAgent = new Agent({ bodyTimeout: 0 })

export const agentLinkFetch: typeof fetch = ((input: string | URL, init?: RequestInit) =>
  undiciFetch(input, { ...(init as object), dispatcher: streamAgent } as never)) as unknown as typeof fetch

export class AgentLink {
  readonly #address: () => AgentLinkAddress
  readonly #fetch: typeof fetch

  constructor(address: () => AgentLinkAddress, doFetch: typeof fetch = fetch) {
    this.#address = address
    this.#fetch = doFetch
  }

  async call(contractId: string, name: string, input: unknown): Promise<unknown> {
    const { baseUrl, token } = this.#address()
    const response = await this.#fetch(`${baseUrl}/api/${contractId}/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token ?? ''}` },
      body: JSON.stringify(input),
    })
    const body: unknown = await response.json().catch(() => undefined)
    if (!response.ok) {
      const code = typeof body === 'object' && body !== null && 'error' in body ? (body as { error?: { code?: string } }).error?.code : undefined
      throw new Error(`backend-next ${contractId}.${name} failed: HTTP ${response.status}${code ? ` ${code}` : ''}`)
    }
    return body
  }

  async *stream(options: { signal?: AbortSignal } = {}): AsyncGenerator<AgentStreamFrame> {
    const { baseUrl, token } = this.#address()
    const response = await this.#fetch(`${baseUrl}/api/stream`, {
      headers: { authorization: `Bearer ${token ?? ''}`, accept: 'text/event-stream' },
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    })
    if (!response.ok || response.body === null) throw new Error(`backend-next stream HTTP ${response.status}`)
    const events = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream())
    for await (const event of events) yield JSON.parse(event.data) as AgentStreamFrame
  }
}
