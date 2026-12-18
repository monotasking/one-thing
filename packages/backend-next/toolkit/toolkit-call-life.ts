import type { Clock } from '@onething/backend-next/clock'
import { CallOutput, type CallOutputOptions } from './toolkit-call-output.js'

export interface CallLifeOptions extends CallOutputOptions {
  readonly runSignal: AbortSignal
}

export class CallLife {
  readonly output: CallOutput
  readonly startedAt: number
  queued = false
  detached = false
  private readonly controller = new AbortController()
  private readonly clock: Clock
  private readonly unlinkRun: () => void
  private onStarted: () => void = () => {}

  constructor(options: CallLifeOptions) {
    this.output = new CallOutput(options)
    this.clock = options.clock
    this.startedAt = options.clock.now()
    const { runSignal } = options
    const abort = (): void => { this.controller.abort() }
    if (runSignal.aborted) abort()
    runSignal.addEventListener('abort', abort, { once: true })
    this.unlinkRun = () => { runSignal.removeEventListener('abort', abort) }
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  stop(): void {
    this.controller.abort()
  }

  markQueued(): void {
    this.queued = true
  }

  markStarted(): void {
    if (!this.queued) return
    this.queued = false
    this.onStarted()
  }

  async within<T>(work: Promise<T>, ms: number): Promise<{ readonly done: T } | null> {
    if (ms <= 0) return null
    const timer = { cancel: () => {} }
    const late = new Promise<null>((resolve) => { timer.cancel = this.clock.setTimeout(() => { resolve(null) }, ms) })
    try {
      return await Promise.race([work.then((done) => ({ done })), late])
    } finally {
      timer.cancel()
    }
  }

  detach(): void {
    this.detached = true
    this.unlinkRun()
  }

  whenStarted(listener: () => void): void {
    this.onStarted = listener
  }

  settle(): void {
    this.unlinkRun()
  }
}
