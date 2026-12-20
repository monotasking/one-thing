import { holdOpenMarker } from './open-marker'
import { tokenizeWords } from './word-tokens'

export const PACE_TICK_MS = 32

const MAX_LAG_S = 0.4
const MIN_LAG_S = 0.08
const LAG_PER_GAP = 1.5
const GAP_WEIGHT = 0.2
const PAUSE_S = 1
const DRAIN_S = 0.26
const FLOOR_CPS = 24
const DAMPING = 4
const QUIET_S = 0.15
const LONG_WORD = 24
const LOOKAHEAD = 64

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

export function wordCut(text: string, from: number, want: number, lastWordReady: boolean): number {
  if (want >= text.length && lastWordReady) return text.length
  if (want <= from) return from
  const base = text.lastIndexOf('\n', Math.max(0, from - 1)) + 1
  const limit = Math.min(text.length, want + LOOKAHEAD)
  const words = tokenizeWords(text.slice(base, limit))
  let cut = from
  for (let index = 0; index < words.length; index += 1) {
    const start = base + words[index]!.start
    const end = start + words[index]!.text.length
    const growing = end === text.length && !lastWordReady
    if (end <= want && !growing) {
      cut = Math.max(cut, end)
      continue
    }
    if (words[index]!.text.length > LONG_WORD) cut = Math.max(cut, Math.min(want, end))
    break
  }
  return cut
}

export interface PaceBufferOptions {
  clock?: PaceClock
  fromStart?: boolean
  markdown?: boolean
}

export class PaceBuffer {
  private readonly clock: PaceClock
  private readonly markdown: boolean
  private readonly listeners = new Set<() => void>()

  private source = ''
  private shown = 0
  private position = 0
  private rate = FLOOR_CPS
  private drainRate = 0
  private closed = false
  private primed: boolean
  private enabled = true
  private disposed = false
  private lastArrival = 0
  private lag = MAX_LAG_S
  private gap: number | null = null
  private lastTick: number | null = null
  private timer: number | null = null
  private frame: number | null = null

  private cache = ''
  private cacheKey = ''
  private published = ''

  constructor(options: PaceBufferOptions = {}) {
    this.clock = options.clock ?? defaultClock()
    this.primed = options.fromStart === true
    this.markdown = options.markdown !== false
  }

  arrive(text: string, closed = false): void {
    this.disposed = false
    const closing = closed !== this.closed
    this.closed = closed
    if (!this.primed || !this.enabled || !text.startsWith(this.source)) {
      this.primed = true
      this.showAll(text)
      return
    }
    if (text !== this.source) {
      this.source = text
      this.cacheKey = ''
      this.drainRate = 0
      this.noteArrival(this.clock.now())
    } else if (!closing) {
      return
    }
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
    if (enabled) this.ensureTick()
    else this.showAll(this.source)
  }

  getSnapshot = (): string => {
    const key = `${this.shown}|${this.closed}`
    if (this.cacheKey !== key) {
      const visible = safeSlice(this.source, this.shown)
      const finished = this.closed && this.shown >= this.source.length
      this.cache = this.markdown && !finished ? holdOpenMarker(visible) : visible
      this.cacheKey = key
    }
    return this.cache
  }

  caughtUp = (): boolean => this.shown >= this.source.length

  subscribe = (listener: () => void): (() => void) => {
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

  private noteArrival(now: number): void {
    const gap = now - this.lastArrival
    if (this.lastArrival > 0 && gap < PAUSE_S) {
      this.gap = this.gap === null ? gap : this.gap + (gap - this.gap) * GAP_WEIGHT
      this.lag = Math.min(MAX_LAG_S, Math.max(MIN_LAG_S, this.gap * LAG_PER_GAP))
    }
    this.lastArrival = now
  }

  private showAll(text: string): void {
    this.source = text
    this.cacheKey = ''
    this.shown = text.length
    this.position = text.length
    this.rate = FLOOR_CPS
    this.drainRate = 0
    this.lastTick = null
    this.stopTimer()
    this.schedulePublish()
  }

  private ensureTick(): void {
    if (this.disposed || !this.enabled || this.timer != null) return
    if (this.shown >= this.source.length) {
      this.schedulePublish()
      return
    }
    this.tick()
  }

  private readonly tick = (): void => {
    this.timer = null
    if (this.disposed || !this.enabled) return

    const now = this.clock.now()
    const dt = this.lastTick == null ? 0 : now - this.lastTick
    this.lastTick = now

    const length = this.source.length
    const backlog = Math.max(0, length - this.position)
    if (this.closed) {
      this.drainRate ||= Math.max(this.rate, backlog / DRAIN_S)
      this.rate = this.drainRate
    } else {
      const target = Math.max(FLOOR_CPS, backlog / this.lag)
      this.rate += (target - this.rate) * Math.min(1, (dt * DAMPING) / this.lag)
    }
    this.position = Math.min(length, this.position + this.rate * dt)

    const lastWordReady = this.closed || now - this.lastArrival >= QUIET_S
    this.shown = wordCut(this.source, this.shown, Math.floor(this.position), lastWordReady)

    this.schedulePublish()
    if (this.shown < length) {
      this.timer = this.clock.setTimer(this.tick, PACE_TICK_MS)
      return
    }
    this.lastTick = null
    this.rate = FLOOR_CPS
    this.drainRate = 0
  }

  private schedulePublish(): void {
    if (this.frame != null || this.disposed) return
    this.frame = this.clock.requestFrame(() => {
      this.frame = null
      if (this.disposed) return
      const state = `${this.caughtUp()}|${this.source.length}|${this.getSnapshot()}`
      if (state === this.published) return
      this.published = state
      for (const listener of [...this.listeners]) listener()
    })
  }

  private stopTimer(): void {
    if (this.timer == null) return
    this.clock.clearTimer(this.timer)
    this.timer = null
  }
}
