import { FrameCoalescer } from '../../ui/frame-coalescer'
import { seatHeight } from '../seat'
import type { ScrollPort } from './scroll-port'

export class TailPad {
  readonly #port: ScrollPort
  readonly #coalescer: FrameCoalescer

  #wanted = 0
  #written: number | undefined = undefined
  #landed = false
  #active = false
  #absorbed = 0

  constructor(port: ScrollPort) {
    this.#port = port
    this.#coalescer = new FrameCoalescer(() => this.flushNow())
  }

  set active(next: boolean) {
    this.#active = next
  }

  get active(): boolean {
    return this.#active
  }

  get landed(): boolean {
    return this.#landed
  }

  set landed(next: boolean) {
    this.#landed = next
  }

  get written(): number | undefined {
    return this.#written
  }

  get height(): number {
    return Math.max(this.#wanted, this.#absorbed)
  }

  get absorbed(): number {
    return this.#absorbed
  }

  requestAbsorb(shrinkPx: number, landingTop?: number): number {
    if (!(shrinkPx > 0)) return 0
    const m = this.#port.measure()
    if (!m) return 0
    const top = landingTop ?? m.scrollTop
    const contentAfter = m.scrollHeight - (this.#written ?? 0) - shrinkPx
    const needed = Math.max(0, top + m.clientHeight - contentAfter)
    const required = Math.min(needed, m.clientHeight)
    if (required <= this.#absorbed) return 0
    const gained = required - this.#absorbed
    this.#absorbed = required
    this.flushNow()
    return gained
  }

  relax(gap: number): void {
    if (this.#absorbed <= 0) return
    const needed = Math.max(0, (this.#written ?? 0) - gap)
    if (needed >= this.#absorbed) return
    this.#absorbed = needed
    this.#coalescer.schedule()
  }

  releaseAbsorbed(): void {
    if (this.#absorbed === 0) return
    this.#absorbed = 0
    this.#coalescer.schedule()
  }

  measure(): number {
    const geometry = this.#active && this.#landed ? this.#port.measureSeat() : undefined
    const next = geometry ? seatHeight(geometry) : 0
    this.#wanted = next
    if (next !== this.#written) this.#coalescer.schedule()
    return next
  }

  flushNow(): void {
    const next = this.height
    if (this.#written === next) return
    if (!this.#port.writePadHeight(next)) return
    this.#written = next
  }

  retire(): void {
    this.#written = undefined
    this.#wanted = 0
    this.#absorbed = 0
    this.#landed = false
  }

  dispose(): void {
    this.#coalescer.cancel()
  }
}
