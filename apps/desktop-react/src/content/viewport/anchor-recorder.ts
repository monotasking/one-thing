import type { ScrollAnchor } from '../../data/session-view-state'

export class AnchorRecorder {
  readonly #hasLayout: () => boolean
  readonly #measure: () => ScrollAnchor | undefined
  readonly #save: (sessionId: string, anchor: ScrollAnchor | undefined) => void
  readonly #settleMs: number
  readonly #timers: TimerPort
  #handle: number | undefined = undefined

  constructor(options: {
    hasLayout: () => boolean
    measure: () => ScrollAnchor | undefined
    save: (sessionId: string, anchor: ScrollAnchor | undefined) => void
    settleMs: number
    timers?: TimerPort
  }) {
    this.#hasLayout = options.hasLayout
    this.#measure = options.measure
    this.#save = options.save
    this.#settleMs = options.settleMs
    this.#timers = options.timers ?? hostTimers
  }

  schedule(sessionId: string): void {
    if (this.#handle !== undefined) this.#timers.clear(this.#handle)
    this.#handle = this.#timers.set(() => {
      this.#handle = undefined
      if (this.#hasLayout()) this.#save(sessionId, this.#measure())
    }, this.#settleMs)
  }

  saveNow(sessionId: string): void {
    this.#save(sessionId, this.#measure())
  }

  cancel(): void {
    if (this.#handle === undefined) return
    this.#timers.clear(this.#handle)
    this.#handle = undefined
  }

  get pending(): boolean {
    return this.#handle !== undefined
  }
}

export interface TimerPort {
  set(cb: () => void, ms: number): number
  clear(handle: number): void
}

export const hostTimers: TimerPort = {
  set: (cb, ms) => window.setTimeout(cb, ms),
  clear: (handle) => window.clearTimeout(handle),
}

export class FakeTimers implements TimerPort {
  #next = 1
  readonly #queue = new Map<number, { cb: () => void; at: number }>()
  time = 0

  set(cb: () => void, ms: number): number {
    const handle = this.#next++
    this.#queue.set(handle, { cb, at: this.time + ms })
    return handle
  }

  clear(handle: number): void {
    this.#queue.delete(handle)
  }

  advance(ms: number): void {
    this.time += ms
    for (const [handle, row] of [...this.#queue]) {
      if (row.at > this.time) continue
      this.#queue.delete(handle)
      row.cb()
    }
  }

  get pending(): number {
    return this.#queue.size
  }
}
