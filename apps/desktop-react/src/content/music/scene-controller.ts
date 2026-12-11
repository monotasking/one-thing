import { MUSIC_SPIN_DOWN_MS, MUSIC_SPIN_UP_MS } from '../../components/motion'



export const SPIN_DEG_PER_S = 200
const MAX_FRAME_S = 0.05

export interface FrameSource {
  request(callback: (now: number) => void): number
  cancel(id: number): void
}

export function browserFrames(): FrameSource | null {
  if (typeof requestAnimationFrame !== 'function') return null
  return {
    request: (callback) => requestAnimationFrame(callback),
    cancel: (id) => cancelAnimationFrame(id),
  }
}

export class SpinLoop {
  private readonly frames: FrameSource | null
  private targets: HTMLElement[] = []
  private spinning = false
  private suspended = false
  private velocity = 0
  private angle = 0
  private frame = 0
  private last: number | null = null

  private readonly onAngle: ((deg: number) => void) | undefined

  constructor(frames: FrameSource | null, onAngle?: (deg: number) => void) {
    this.frames = frames
    this.onAngle = onAngle
  }

  attach(targets: readonly (HTMLElement | null)[]): void {
    this.targets = targets.filter((el): el is HTMLElement => el !== null)
    this.paint()
  }

  set(spinning: boolean, instant = false): void {
    this.spinning = spinning
    if (instant) this.velocity = spinning ? SPIN_DEG_PER_S : 0
    this.kick()
  }

  setSuspended(suspended: boolean): void {
    if (this.suspended === suspended) return
    this.suspended = suspended
    if (suspended) {
      this.stop()
      return
    }
    this.velocity = this.spinning ? SPIN_DEG_PER_S : 0
    this.kick()
  }

  running(): boolean {
    return this.frame !== 0
  }

  speed(): number {
    return this.velocity
  }

  dispose(): void {
    this.stop()
    this.targets = []
  }

  step(dt: number): void {
    const target = this.spinning ? SPIN_DEG_PER_S : 0
    if (this.velocity < target) {
      this.velocity = Math.min(target, this.velocity + (SPIN_DEG_PER_S * dt * 1000) / MUSIC_SPIN_UP_MS)
    } else if (this.velocity > target) {
      this.velocity = Math.max(target, this.velocity - (SPIN_DEG_PER_S * dt * 1000) / MUSIC_SPIN_DOWN_MS)
    }
    this.angle = (this.angle + this.velocity * dt) % 360
  }

  private kick(): void {
    if (this.frame !== 0 || this.suspended || !this.frames) return
    if (!this.spinning && this.velocity === 0) return
    this.last = null
    this.frame = this.frames.request(this.tick)
  }

  private stop(): void {
    if (this.frame !== 0) this.frames?.cancel(this.frame)
    this.frame = 0
    this.last = null
  }

  private readonly tick = (now: number): void => {
    this.frame = 0
    const dt = this.last === null ? 0 : Math.min(MAX_FRAME_S, Math.max(0, now - this.last) / 1000)
    this.last = now
    this.step(dt)
    this.paint()
    if (this.spinning || this.velocity > 0) {
      const frames = this.frames
      if (frames) this.frame = frames.request(this.tick)
    }
  }

  private paint(): void {
    const value = `rotate(${this.angle}deg)`
    for (const el of this.targets) el.style.transform = value
    this.onAngle?.(this.angle)
  }
}
