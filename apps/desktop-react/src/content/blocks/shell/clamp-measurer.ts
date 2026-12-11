
interface ClampEntry {
  outer: HTMLElement
  report: (overflows: boolean) => void
}

export class ClampMeasurer {
  #observer: ResizeObserver | undefined
  readonly #entries = new Map<Element, ClampEntry>()

  get size(): number {
    return this.#entries.size
  }

  observe(inner: HTMLElement, outer: HTMLElement, report: (overflows: boolean) => void): void {
    if (typeof ResizeObserver === 'undefined') return
    this.#entries.set(inner, { outer, report })
    this.#observer ??= new ResizeObserver((entries) => this.#flush(entries))
    this.#observer.observe(inner)
  }

  unobserve(inner: HTMLElement): void {
    this.#entries.delete(inner)
    this.#observer?.unobserve(inner)
  }

  reset(): void {
    this.#observer?.disconnect()
    this.#observer = undefined
    this.#entries.clear()
  }

  #flush(entries: readonly ResizeObserverEntry[]): void {
    const measured: Array<[ClampEntry, boolean]> = []
    for (const entry of entries) {
      const record = this.#entries.get(entry.target)
      if (!record) continue
      const client = record.outer.clientHeight
      if (client <= 0) continue
      measured.push([record, record.outer.scrollHeight > client + 1])
    }
    for (const [record, overflows] of measured) record.report(overflows)
  }
}

export const clampMeasurer = new ClampMeasurer()

if (import.meta.hot) {
  import.meta.hot.dispose(() => clampMeasurer.reset())
}
