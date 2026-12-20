import { hostFrames, type FramePort } from './slide'
import type { ScrollPort } from './scroll-port'

export const FOLLOW_BUFFER_MS = 120
export const FOLLOW_ROOM_LINES = 6

const MAX_FRAME_MS = 60
const BEAT_WEIGHT = 0.1
const BEAT_SLACK = 1.2
const ROOM_BUDGET = 0.7
const LATE_SLACK = 1.3
const PACE_WINDOW_S = 0.18
const HURRY_WINDOW_S = 0.09
const REST_PX = 0.5
const REST_SPEED = 4
const USER_MOVE_PX = 1
const RETURN_SCREENS = 2

export interface GlideOptions {
  frames?: FramePort
  roomPx: () => number
  vanishingPx?: () => number
  returnMs: () => number
  onStep: () => void
}

interface Return {
  from: number
  elapsed: number
  ms: number
}

export class Glide {
  readonly #port: ScrollPort
  readonly #frames: FramePort
  readonly #options: GlideOptions

  #frame = 0
  #running = false
  #last: number | undefined = undefined
  #beat: number | undefined = undefined
  #wrote: number | undefined = undefined
  #bottom = 0
  #top = 0
  #velocity = 0
  #pace = 0
  #hurry = 1
  #return: Return | undefined = undefined

  constructor(port: ScrollPort, options: GlideOptions) {
    this.#port = port
    this.#options = options
    this.#frames = options.frames ?? hostFrames
  }

  get running(): boolean {
    return this.#running
  }

  wake(): void {
    if (this.#running) return
    const m = this.#port.measure()
    if (!m) return
    if (!this.#frames.available) {
      this.#port.stickToBottom('tail-growth')
      return
    }
    this.#begin(m.scrollTop, this.#bottomOf(m.scrollTop, m.gap))
  }

  returnToBottom(): void {
    this.stop()
    const m = this.#port.measure()
    if (!m) return
    const ms = this.#options.returnMs()
    if (ms === 0 || m.gap < 1 || !this.#frames.available) {
      this.#port.stickToBottom('tail-growth')
      return
    }
    const bottom = m.scrollTop + m.gap
    const from = Math.max(m.scrollTop, bottom - m.clientHeight * RETURN_SCREENS)
    if (from > m.scrollTop) this.#port.setTop(from, 'tail-growth')
    this.#return = { from, elapsed: 0, ms }
    this.#begin(from, bottom)
  }

  stop(): void {
    if (this.#frame && this.#frames.available) this.#frames.cancel(this.#frame)
    this.#frame = 0
    this.#running = false
    this.#last = undefined
    this.#beat = undefined
    this.#wrote = undefined
    this.#velocity = 0
    this.#pace = 0
    this.#hurry = 1
    this.#return = undefined
  }

  #begin(top: number, bottom: number): void {
    this.#running = true
    this.#top = top
    this.#bottom = bottom
    this.#frame = this.#frames.request(this.#step)
  }

  readonly #step = (now: number): void => {
    this.#frame = 0
    const seconds = this.#secondsSince(now)
    this.#last = now
    const m = this.#port.measure()
    if (!m || this.#movedByUser(m.scrollTop, m.gap)) {
      this.stop()
      return
    }
    const bottom = this.#bottomOf(m.scrollTop, m.gap)
    const grown = Math.max(0, bottom - this.#bottom)
    this.#bottom = bottom
    if (seconds > 0) {
      this.#pace += (grown / seconds - this.#pace) * (1 - Math.exp(-seconds / PACE_WINDOW_S))
      if (this.#return) this.#advanceReturn(this.#return, bottom, seconds)
      else this.#chase(bottom, seconds)
    }
    const resting = !this.#return && bottom - this.#top < REST_PX && this.#velocity < REST_SPEED
    if (resting) this.#top = bottom
    this.#port.setTop(this.#top, 'tail-growth')
    this.#wrote = this.#port.top
    this.#options.onStep()
    if (resting) this.stop()
    else this.#frame = this.#frames.request(this.#step)
  }

  #secondsSince(now: number): number {
    if (this.#last === undefined) return 0
    const elapsed = Math.max(0, Math.min(MAX_FRAME_MS, now - this.#last))
    const beat = this.#beat ?? elapsed
    this.#beat = beat + (elapsed - beat) * BEAT_WEIGHT
    return Math.min(elapsed, beat * BEAT_SLACK) / 1000
  }

  #bottomOf(top: number, gap: number): number {
    return Math.max(top, top + gap - (this.#options.vanishingPx?.() ?? 0))
  }

  #movedByUser(top: number, gap: number): boolean {
    const wrote = this.#wrote
    if (wrote === undefined || Math.abs(top - wrote) <= USER_MOVE_PX) return false
    const clampedByShrink = top < wrote && gap <= USER_MOVE_PX
    if (top > wrote || clampedByShrink) {
      this.#top = top
      return false
    }
    return true
  }

  #chase(bottom: number, seconds: number): void {
    const base = FOLLOW_BUFFER_MS / 1000
    const late = Math.max(0.01, bottom - this.#top)
    const expected = Math.max(0.01, this.#pace * base)
    const room = Math.max(1, this.#options.roomPx() * ROOM_BUDGET)
    const wanted = Math.min(1, room / expected) * Math.min(1, (room * LATE_SLACK) / late)
    this.#hurry += (wanted - this.#hurry) * (1 - Math.exp(-seconds / HURRY_WINDOW_S))
    const stiffness = 2 / (base * this.#hurry)
    const offset = this.#top - bottom
    const drive = this.#velocity + stiffness * offset
    const decay = Math.exp(-stiffness * seconds)
    this.#top = Math.min(bottom, bottom + (offset + drive * seconds) * decay)
    this.#velocity = (this.#velocity - stiffness * drive * seconds) * decay
  }

  #advanceReturn(back: Return, bottom: number, seconds: number): void {
    back.elapsed += seconds * 1000
    const progress = Math.min(1, back.elapsed / back.ms)
    const eased = 1 - (1 - progress) ** 3
    const goal = Math.max(back.from, bottom - (this.#pace * FOLLOW_BUFFER_MS) / 1000)
    const next = Math.min(bottom, back.from + (goal - back.from) * eased)
    this.#velocity = Math.max(0, (next - this.#top) / seconds)
    this.#top = next
    if (progress === 1) {
      this.#return = undefined
      this.#velocity = this.#pace
    }
  }
}
