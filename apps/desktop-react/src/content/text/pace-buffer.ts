
export const PACE_TICK_MS = 50
const PACE_TICK_S = PACE_TICK_MS / 1000

export const PACE_FLOOR_S = 10

export interface PaceClock {
  now(): number
  setTimer(fn: () => void, ms: number): number
  clearTimer(id: number): void
  requestFrame(fn: () => void): number
  cancelFrame(id: number): void
}

function defaultClock(): PaceClock {
  const raf =
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame
      : (fn: FrameRequestCallback) => setTimeout(() => fn(Date.now()), 16) as unknown as number
  const caf =
    typeof cancelAnimationFrame === 'function'
      ? cancelAnimationFrame
      : (id: number) => clearTimeout(id)
  return {
    now: () => performance.now() / 1000,
    setTimer: (fn, ms) => setTimeout(fn, ms) as unknown as number,
    clearTimer: (id) => clearTimeout(id),
    requestFrame: (fn) => raf(fn),
    cancelFrame: (id) => caf(id),
  }
}

export function safeSlice(text: string, length: number): string {
  if (length <= 0) return ''
  if (length >= text.length) return text
  const prev = text.charCodeAt(length - 1)
  const next = text.charCodeAt(length)
  const high = prev >= 0xd800 && prev <= 0xdbff
  const low = next >= 0xdc00 && next <= 0xdfff
  return text.slice(0, high && low ? length - 1 : length)
}

export class PaceBuffer {
  private readonly clock: PaceClock
  private readonly floorS: number
  private readonly listeners = new Set<() => void>()

  private source = ''
  private shown = 0
  private rate = 1
  private lastTarget = 0
  private lastArrival: number | null = null
  private lastDrain: number | null = null
  private carry = 0
  private primed = false
  private enabled = true
  private disposed = false
  private timer: number | null = null
  private frame: number | null = null

  private cache = ''
  private cacheShown = -1

  constructor(options: { clock?: PaceClock; floorSeconds?: number } = {}) {
    this.clock = options.clock ?? defaultClock()
    this.floorS = options.floorSeconds ?? PACE_FLOOR_S
  }

  arrive(text: string): void {
    this.disposed = false
    if (!this.primed) {
      this.primed = true
      this.setSource(text, true)
      return
    }
    if (text === this.source) return
    if (!text.startsWith(this.source) || !this.enabled) {
      this.setSource(text, true)
      return
    }
    this.source = text
    this.ensureTick()
  }

  setEnabled(enabled: boolean): void {
    const revived = this.disposed
    this.disposed = false
    if (this.enabled === enabled) {
      if (revived && enabled) this.ensureTick()
      return
    }
    this.enabled = enabled
    if (!enabled) {
      this.shown = this.source.length
      this.lastTarget = this.source.length
      this.stopTimer()
      this.lastDrain = null
      this.carry = 0
      return
    }
    this.ensureTick()
  }

  getSnapshot(): string {
    if (this.cacheShown !== this.shown) {
      this.cache = safeSlice(this.source, this.shown)
      this.cacheShown = this.shown
    }
    return this.cache
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  dispose(): void {
    this.disposed = true
    this.stopTimer()
    if (this.frame != null) {
      this.clock.cancelFrame(this.frame)
      this.frame = null
    }
    this.listeners.clear()
  }

  private setSource(text: string, showAll: boolean): void {
    this.source = text
    this.cacheShown = -1
    if (showAll || this.shown > text.length) this.shown = text.length
    this.lastTarget = text.length
    if (!this.enabled || showAll) {
      this.shown = text.length
      this.rate = 1
      this.lastArrival = null
      this.lastDrain = null
      this.carry = 0
      this.stopTimer()
      this.schedulePublish()
      return
    }
    this.ensureTick()
  }

  private ensureTick(): void {
    if (this.disposed || !this.enabled || this.timer != null) return
    this.tick()
  }

  private readonly tick = (): void => {
    this.timer = null
    if (this.disposed || !this.enabled) return

    const now = this.clock.now()
    const arrived = this.source.length - this.lastTarget
    this.lastTarget = this.source.length
    if (arrived > 0) {
      this.rate =
        this.lastArrival == null
          ? arrived
          : Math.max(
              1,
              (0.1 * arrived) / Math.max(now - this.lastArrival, this.floorS) + 0.9 * this.rate,
            )
      this.lastArrival = now
    }

    const dt = this.lastDrain == null ? 0 : now - this.lastDrain
    this.lastDrain = now
    const backlog = this.source.length - this.shown
    for (let i = 0; i < (dt + this.carry) / PACE_TICK_S; i += 1) {
      if (backlog !== 0 && backlog < this.rate * 1.5) this.rate = (backlog + this.rate * 1.5) / 2
      if (backlog > this.rate / 1.2) this.rate = (backlog + this.rate / 1.2) / 2
    }
    this.rate = Math.max(1, this.rate)

    const step = dt * this.rate + this.carry
    const whole = Math.floor(step)
    this.carry = step - whole
    if (whole >= 1) this.shown = Math.min(this.shown + whole, this.source.length)

    if (this.shown >= this.source.length) {
      this.lastDrain = null
      this.carry = 0
    }

    this.schedulePublish()
    if (this.shown < this.source.length) this.timer = this.clock.setTimer(this.tick, PACE_TICK_MS)
  }

  private schedulePublish(): void {
    if (this.frame != null || this.disposed) return
    this.frame = this.clock.requestFrame(() => {
      this.frame = null
      if (this.disposed) return
      const before = this.cache
      const next = this.getSnapshot()
      if (next === before) return
      for (const listener of [...this.listeners]) listener()
    })
  }

  private stopTimer(): void {
    if (this.timer == null) return
    this.clock.clearTimer(this.timer)
    this.timer = null
  }
}
