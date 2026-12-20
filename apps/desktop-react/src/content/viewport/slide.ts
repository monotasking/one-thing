import type { GeometryCause } from './types'
import type { ScrollPort } from './scroll-port'

export class Slide {
  readonly #port: ScrollPort
  readonly #frames: FramePort
  readonly #durationOf: (distancePx: number) => number
  readonly #onSettle: () => void
  readonly #cause: GeometryCause

  #frame = 0
  #wrote: number | undefined = undefined
  #running = false

  constructor(
    port: ScrollPort,
    options: {
      durationOf: (distancePx: number) => number
      onSettle: () => void
      frames?: FramePort
      cause?: GeometryCause
    },
  ) {
    this.#port = port
    this.#durationOf = options.durationOf
    this.#onSettle = options.onSettle
    this.#frames = options.frames ?? hostFrames
    this.#cause = options.cause ?? 'send-landing'
  }

  get running(): boolean {
    return this.#running
  }

  to(target: number): void {
    const from = this.#port.top
    const distance = Math.abs(target - from)
    const ms = this.#durationOf(distance)
    if (ms === 0 || distance < 1) {
      this.#port.setTop(target, this.#cause)
      this.#onSettle()
      return
    }
    const started = this.#frames.now()
    const step = () => {
      this.#frame = 0
      if (this.#wrote !== undefined && Math.abs(this.#port.top - this.#wrote) > 1) {
        this.#wrote = undefined
        this.#running = false
        return
      }
      const k = Math.min(1, (this.#frames.now() - started) / ms)
      const eased = 1 - (1 - k) ** 3
      this.#port.setTop(from + (target - from) * eased, this.#cause)
      this.#wrote = this.#port.top
      if (k < 1) this.#frame = this.#frames.request(step)
      else {
        this.#wrote = undefined
        this.#running = false
        this.#onSettle()
      }
    }
    if (!this.#frames.available) {
      this.#port.setTop(target, this.#cause)
      this.#onSettle()
      return
    }
    this.#running = true
    this.#frame = this.#frames.request(step)
  }

  cancel(): void {
    if (this.#frame && this.#frames.available) this.#frames.cancel(this.#frame)
    this.#frame = 0
    this.#wrote = undefined
    this.#running = false
  }
}

export interface FramePort {
  readonly available: boolean
  request(cb: (refreshedAt: number) => void): number
  cancel(handle: number): void
  now(): number
}

export const hostFrames: FramePort = {
  get available() {
    return typeof requestAnimationFrame === 'function'
  },
  request: (cb) => requestAnimationFrame(cb),
  cancel: (handle) => {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
  },
  now: () => performance.now(),
}

export class FakeFrames implements FramePort {
  available = true
  time = 0
  #next = 1
  #queue = new Map<number, (refreshedAt: number) => void>()

  request(cb: (refreshedAt: number) => void): number {
    const handle = this.#next++
    this.#queue.set(handle, cb)
    return handle
  }

  cancel(handle: number): void {
    this.#queue.delete(handle)
  }

  now(): number {
    return this.time
  }

  tick(ms: number): void {
    this.time += ms
    const batch = [...this.#queue.values()]
    this.#queue.clear()
    for (const cb of batch) cb(this.time)
  }

  get pending(): number {
    return this.#queue.size
  }
}
