import type { ToolMedia } from '@onething/contract/session-records'
import type { Clock } from '@onething/backend-next/clock'
import { CallOutput, type CallOutputOptions } from './toolkit-call-output.js'

export interface CallLifeOptions extends CallOutputOptions {
  readonly runSignal: AbortSignal
}

export class CallLife {
  readonly output: CallOutput
  startedAt: number
  queued = false
  detached = false
  readonly media: ToolMedia[] = []
  private readonly controller = new AbortController()
  private readonly clock: Clock
  private readonly unlinkRun: () => void
  private onStarted: () => void = () => {}
  private holds = 0
  private heldSince = 0
  private countdown: { readonly fire: () => void; remaining: number; since: number; cancel: () => void } | null = null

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
    if (ms <= 0 && this.holds === 0) return null
    const late = new Promise<null>((resolve) => { this.countdown = { fire: () => { resolve(null) }, remaining: ms, since: 0, cancel: () => {} } })
    if (this.holds === 0) this.resumeCountdown()
    try {
      return await Promise.race([work.then((done) => ({ done })), late])
    } finally {
      this.countdown?.cancel()
      this.countdown = null
    }
  }

  async held<T>(work: () => Promise<T>): Promise<T> {
    if (this.holds === 0) {
      this.heldSince = this.clock.now()
      this.pauseCountdown()
    }
    this.holds += 1
    try {
      return await work()
    } finally {
      this.holds -= 1
      if (this.holds === 0) {
        if (!this.detached) this.startedAt += this.clock.now() - this.heldSince
        this.resumeCountdown()
      }
    }
  }

  private pauseCountdown(): void {
    if (this.countdown === null) return
    this.countdown.cancel()
    this.countdown.remaining -= this.clock.now() - this.countdown.since
  }

  private resumeCountdown(): void {
    const { countdown } = this
    if (countdown === null) return
    if (countdown.remaining <= 0) {
      countdown.fire()
      return
    }
    countdown.since = this.clock.now()
    countdown.cancel = this.clock.setTimeout(countdown.fire, countdown.remaining)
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
