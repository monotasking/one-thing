import type { ExtensionApi } from '@onething/backend-next/extension'

/** 扩展经 api.process.spawn 拿到的子进程。 */
export type NativeChild = ReturnType<ExtensionApi['process']['spawn']>

/** 这么久没有请求就关掉小程序(stdin 一关它就退),下次用到再拉起。 */
export const NATIVE_IDLE_EXIT_MS = 60_000

/** 一次请求最多等这么久;到点就当小程序卡住了,杀掉,下次重拉。 */
export const NATIVE_CALL_TIMEOUT_MS = 15_000

/** 小程序与后端对的协议版本;hello 里对不上就不用它。 */
export const NATIVE_PROTOCOL_VERSION = 4

/** 小程序答的错:code 是固定英文码,驱动按它说人话。 */
export class NativeHelperError extends Error {
  override readonly name = 'NativeHelperError'

  constructor(readonly code: string, message: string) {
    super(message)
  }
}

export interface NativeLinkDeps {
  spawn(): NativeChild
  readonly clock: ExtensionApi['clock']
  readonly log: ExtensionApi['log']
  readonly idleMs?: number
  readonly callTimeoutMs?: number
}

interface Pending {
  resolve(value: Record<string, unknown>): void
  reject(err: Error): void
}

interface Running {
  readonly child: NativeChild
  readonly pending: Map<number, Pending>
  readonly detach: () => void
}

/**
 * 和 onething-computer 说话:一行一个 JSON 请求、一行一个回答,按 id 对号。懒起、空闲关、卡住杀;
 * 小程序在请求半路退了(崩了),只读的请求自动重试一次。
 */
export class NativeLink {
  private running: Running | null = null
  private nextId = 1
  private cancelIdle: (() => void) | null = null

  constructor(private readonly deps: NativeLinkDeps) {}

  async call(method: string, params: Record<string, unknown>, signal: AbortSignal, options: { readonly retry?: boolean } = {}): Promise<Record<string, unknown>> {
    try {
      return await this.callOnce(method, params, signal)
    } catch (err) {
      if (options.retry !== true || !(err instanceof NativeHelperError) || err.code !== 'helper_exited' || signal.aborted) throw err
      this.deps.log.warn('computer native helper exited mid-call, retrying once', { method })
      return this.callOnce(method, params, signal)
    }
  }

  async close(): Promise<void> {
    this.cancelIdle?.()
    this.cancelIdle = null
    const running = this.running
    if (running === null) return
    this.stop(running, new NativeHelperError('helper_closed', '电脑操控驱动已关闭'))
    await running.child.exited
  }

  private callOnce(method: string, params: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
    signal.throwIfAborted()
    this.cancelIdle?.()
    this.cancelIdle = null
    const running = this.started()
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timeout = this.deps.clock.setTimeout(() => {
        this.deps.log.warn('computer native helper timed out, killing it', { method, id })
        this.stop(running, new NativeHelperError('timeout', `电脑操控驱动 ${Math.round((this.deps.callTimeoutMs ?? NATIVE_CALL_TIMEOUT_MS) / 1000)} 秒没有回答(${method})`))
      }, this.deps.callTimeoutMs ?? NATIVE_CALL_TIMEOUT_MS)
      const onAbort = (): void => { settle(); reject(signal.reason instanceof Error ? signal.reason : new Error('已中止')) }
      const settle = (): void => {
        timeout()
        signal.removeEventListener('abort', onAbort)
        running.pending.delete(id)
        if (running.pending.size === 0 && this.running === running) this.armIdle(running)
      }
      running.pending.set(id, {
        resolve: (value) => { settle(); resolve(value) },
        reject: (err) => { settle(); reject(err) },
      })
      signal.addEventListener('abort', onAbort, { once: true })
      running.child.write(`${JSON.stringify({ id, method, params })}\n`)
    })
  }

  private started(): Running {
    if (this.running !== null) return this.running
    const child = this.deps.spawn()
    const pending = new Map<number, Pending>()
    const stopLines = child.onLine((line) => { this.answer(pending, line) })
    const running: Running = { child, pending, detach: stopLines }
    this.running = running
    void child.exited.then((exit) => {
      if (this.running === running) this.running = null
      stopLines()
      if (pending.size > 0) this.deps.log.warn('computer native helper exited', { code: exit.code, signal: exit.signal, pending: pending.size })
      this.rejectAll(pending, new NativeHelperError('helper_exited', `电脑操控驱动意外退出了(退出码 ${exit.code ?? exit.signal ?? '未知'})`))
    })
    return running
  }

  private answer(pending: Map<number, Pending>, line: string): void {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      this.deps.log.warn('computer native helper printed a non-JSON line', { line: line.slice(0, 200) })
      return
    }
    if (typeof message !== 'object' || message === null) return
    const { id, result, error } = message as { id?: unknown; result?: unknown; error?: unknown }
    if (typeof id !== 'number') {
      this.deps.log.warn('computer native helper answered without id', { error })
      return
    }
    const waiting = pending.get(id)
    if (waiting === undefined) return
    if (typeof error === 'object' && error !== null) {
      const { code, message: text } = error as { code?: unknown; message?: unknown }
      waiting.reject(new NativeHelperError(typeof code === 'string' ? code : 'internal', typeof text === 'string' ? text : '电脑操控驱动出错'))
      return
    }
    waiting.resolve(typeof result === 'object' && result !== null ? result as Record<string, unknown> : {})
  }

  private armIdle(running: Running): void {
    this.cancelIdle?.()
    this.cancelIdle = this.deps.clock.setTimeout(() => {
      this.cancelIdle = null
      if (this.running !== running || running.pending.size > 0) return
      this.deps.log.info('computer native helper idle, closing')
      this.stop(running, new NativeHelperError('helper_closed', '电脑操控驱动已关闭'))
    }, this.deps.idleMs ?? NATIVE_IDLE_EXIT_MS)
  }

  private stop(running: Running, reason: NativeHelperError): void {
    if (this.running === running) this.running = null
    running.detach()
    this.rejectAll(running.pending, reason)
    running.child.kill('SIGTERM')
  }

  private rejectAll(pending: Map<number, Pending>, reason: Error): void {
    const waiting = [...pending.values()]
    pending.clear()
    for (const entry of waiting) entry.reject(reason)
  }
}
