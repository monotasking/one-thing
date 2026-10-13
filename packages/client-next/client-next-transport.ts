import { ContractError, STREAM_PATH, callPath, type ErrorBody, type StreamFrame } from '@onething/contract/contract-define'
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

  async call(contractId: string, name: string, input: unknown): Promise<unknown> {
    let response: Response
    try {
      response = await this.doFetch(`${this.options.baseUrl}${callPath(contractId, name)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.options.token}` },
        body: JSON.stringify(input),
      })
    } catch (err) {
      throw new TransportError(`连不上后端:${this.options.baseUrl}`, err)
    }
    const body: unknown = await response.json().catch(() => undefined)
    if (body === undefined) throw new TransportError(`后端的应答不是 JSON(HTTP ${response.status})`)
    if (response.ok) return body
    const failure = (typeof body === 'object' && body !== null ? body : {}) as Partial<ErrorBody>
    if (failure.error === undefined) throw new TransportError(`后端答了 HTTP ${response.status},但没有错误码`)
    throw new ContractError(failure.error.code, failure.error.message, failure.error.details)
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
