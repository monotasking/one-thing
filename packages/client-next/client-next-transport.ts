import { ContractError, RPC_PATH, STREAM_PATH, type RpcKind, type RpcRequest, type RpcResponse, type StreamFrame } from '@onething/contract/contract-define'
import { EventSourceParserStream } from 'eventsource-parser/stream'

export interface TransportOptions {
  readonly baseUrl: string
  readonly token: string
  readonly fetch?: typeof fetch
}

export class TransportError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message)
    this.name = 'TransportError'
  }
}

export class Transport {
  private readonly doFetch: typeof fetch

  constructor(private readonly options: TransportOptions) {
    this.doFetch = options.fetch ?? fetch
  }

  async rpc(contract: string, kind: RpcKind, name: string, input: unknown): Promise<unknown> {
    const request: RpcRequest = { contract, kind, name, input }
    let response: Response
    try {
      response = await this.doFetch(`${this.options.baseUrl}${RPC_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.options.token}` },
        body: JSON.stringify(request),
      })
    } catch (err) {
      throw new TransportError(`连不上后端:${this.options.baseUrl}`, err)
    }
    const body = (await response.json().catch(() => null)) as RpcResponse | null
    if (body === null) throw new TransportError(`后端的应答不是 JSON(HTTP ${response.status})`)
    if (!body.ok) throw new ContractError(body.error.code, body.error.message, body.error.details)
    return body.output
  }

  async *stream(options: { signal?: AbortSignal; sessionId?: string; after?: number } = {}): AsyncGenerator<StreamFrame> {
    const params = new URLSearchParams()
    if (options.sessionId !== undefined) params.set('session', options.sessionId)
    if (options.after !== undefined) params.set('after', String(options.after))
    const query = params.size > 0 ? `?${params.toString()}` : ''
    let response: Response
    try {
      response = await this.doFetch(`${this.options.baseUrl}${STREAM_PATH}${query}`, {
        headers: { authorization: `Bearer ${this.options.token}`, accept: 'text/event-stream' },
        signal: options.signal,
      })
    } catch (err) {
      throw new TransportError(`连不上后端的事件流:${this.options.baseUrl}`, err)
    }
    if (!response.ok || response.body === null) throw new TransportError(`事件流 HTTP ${response.status}`)
    const events = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream())
    for await (const event of events) yield JSON.parse(event.data) as StreamFrame
  }
}
