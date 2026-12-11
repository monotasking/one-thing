import type { ScrollAnchor } from '../../data/session-view-state'

export const ANCHOR_RESETTLE_ROUNDS = 6

export class EntryRestore {
  #state: { anchor: ScrollAnchor; left: number } | undefined = undefined

  arm(anchor: ScrollAnchor, rounds: number = ANCHOR_RESETTLE_ROUNDS): void {
    this.#state = { anchor, left: rounds }
  }

  clear(): void {
    this.#state = undefined
  }

  get anchor(): ScrollAnchor | undefined {
    return this.#state?.anchor
  }

  consume(applied: boolean, moved: number, eps: number): boolean {
    const state = this.#state
    if (!state) return true
    state.left -= 1
    const landed = !applied || Math.abs(moved) <= eps || state.left <= 0
    if (landed) this.#state = undefined
    return landed
  }

  get left(): number | undefined {
    return this.#state?.left
  }
}
