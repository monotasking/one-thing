import type { ProtocolNotice, ProtocolRequest } from '@onething/contract/extension-protocol'
import { CancellationTokenSource, ErrorCodes, ResponseError, createMessageConnection, type MessageConnection, type MessageReader, type MessageWriter } from 'vscode-jsonrpc/node'

export interface MessagePipe {
  readonly reader: MessageReader
  readonly writer: MessageWriter
}

export class PeerGoneError extends Error {
  override readonly name = 'PeerGoneError'
}

interface ErrorOnWire {
  readonly name: string
  readonly stack: string | null
  readonly code: string | null
  readonly status: number | null
}

export class ProtocolPeer {
  private readonly connection: MessageConnection
  private readonly waiting = new Set<(err: Error) => void>()
  private gone: PeerGoneError | null = null

  constructor({ reader, writer }: MessagePipe) {
    this.connection = createMessageConnection(reader, writer)
    this.connection.onError(() => { this.end('消息管道坏了') })
    this.connection.onClose(() => { this.end('消息管道断了') })
  }

  listen(): void {
    this.connection.listen()
  }

  async request<Params, Result>(message: ProtocolRequest<Params, Result>, params: Params, signal?: AbortSignal): Promise<Result> {
    if (this.gone !== null) throw this.gone
    const cancellation = new CancellationTokenSource()
    const cancel = (): void => { cancellation.cancel() }
    const parting: { reject: (err: Error) => void } = { reject: () => undefined }
    const parted = new Promise<never>((_, reject) => { parting.reject = reject })
    this.waiting.add(parting.reject)
    if (signal?.aborted === true) cancel()
    else signal?.addEventListener('abort', cancel, { once: true })
    try {
      return await Promise.race([this.connection.sendRequest<Result>(message.method, params, cancellation.token).catch(rethrown), parted])
    } finally {
      this.waiting.delete(parting.reject)
      signal?.removeEventListener('abort', cancel)
    }
  }

  notify<Params>(message: ProtocolNotice<Params>, params: Params): void {
    if (this.gone !== null) return
    void this.connection.sendNotification(message.method, params).catch(() => undefined)
  }

  answer<Params, Result>(message: ProtocolRequest<Params, Result>, handler: (params: Params, signal: AbortSignal) => Result | Promise<Result>): void {
    this.connection.onRequest(message.method, async (raw, token) => {
      const controller = new AbortController()
      if (token.isCancellationRequested) controller.abort()
      const listening = token.onCancellationRequested(() => { controller.abort() })
      try {
        return await handler(checked(message, raw), controller.signal)
      } catch (err) {
        return errorOnWire(err)
      } finally {
        listening.dispose()
      }
    })
  }

  hear<Params>(message: ProtocolNotice<Params>, handler: (params: Params) => void): void {
    this.connection.onNotification(message.method, (raw) => { handler(checked(message, raw)) })
  }

  end(reason: string): void {
    if (this.gone !== null) return
    this.gone = new PeerGoneError(reason)
    for (const reject of [...this.waiting]) reject(this.gone)
    this.connection.dispose()
  }
}

function checked<Params>(message: Pick<ProtocolRequest<Params, unknown>, 'method' | 'params'>, raw: unknown): Params {
  const parsed = message.params.safeParse(raw)
  if (parsed.success) return parsed.data
  const [issue] = parsed.error.issues
  throw new TypeError(`${message.method} 的参数不对:${[...issue.path.map(String), issue.message].join(' ')}`)
}

function errorOnWire(err: unknown): ResponseError<ErrorOnWire> {
  const error = err instanceof Error ? err : new Error(String(err))
  const { code, status } = error as { code?: unknown; status?: unknown }
  return new ResponseError(ErrorCodes.InternalError, error.message, { name: error.name, stack: error.stack ?? null, code: typeof code === 'string' ? code : null, status: typeof status === 'number' ? status : null })
}

function rethrown(err: unknown): never {
  if (!(err instanceof ResponseError)) throw err
  const wire = err.data as ErrorOnWire | undefined
  const error = new Error(err.message)
  if (wire === undefined || typeof wire !== 'object') throw error
  error.name = wire.name
  if (wire.stack !== null) error.stack = wire.stack
  throw Object.assign(error, wire.code === null ? {} : { code: wire.code }, wire.status === null ? {} : { status: wire.status })
}
