import type { AnchoredElement } from './scroll-port'

export class IntentWindow {
  #hold: Hold | undefined = undefined

  #justExpired: Hold | undefined = undefined

  open(
    now: number,
    ms: number,
    pinned?: { anchor?: AnchoredElement; top?: number; rejudge?: boolean; growing?: boolean },
  ): void {
    this.#hold = {
      until: now + ms,
      anchor: pinned?.anchor,
      top: pinned?.top,
      rejudge: pinned?.rejudge ?? false,
      growing: pinned?.growing ?? false,
    }
  }

  clear(): void {
    this.#hold = undefined
    this.#justExpired = undefined
  }

  extend(now: number, ms: number): void {
    const hold = this.#hold
    if (!hold?.growing) return
    const until = now + ms
    if (until > hold.until) this.#hold = { ...hold, until }
  }

  current(now: number): Hold | undefined {
    const hold = this.#hold
    if (!hold) return undefined
    if (now > hold.until) {
      this.#hold = undefined
      this.#justExpired = hold
      return undefined
    }
    return hold
  }

  inWindow(now: number): boolean {
    const hold = this.#hold
    return hold !== undefined && now <= hold.until
  }

  takeExpired(): Hold | undefined {
    const done = this.#justExpired
    this.#justExpired = undefined
    return done
  }

  get holdUntil(): number {
    return this.#hold?.until ?? 0
  }
}

export interface Hold {
  readonly until: number
  anchor?: AnchoredElement
  top?: number
  readonly rejudge?: boolean
  readonly growing?: boolean
}
