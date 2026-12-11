import type { GeometryCause } from './types'

export interface GeometryViolationSink {
  (message: string, fields: Record<string, unknown>): void
}

export class GeometryLedger {
  readonly #warn: GeometryViolationSink
  readonly #seen = new Map<string, number>()
  readonly #rows = new Map<string, { height: number; width: number }>()
  readonly #warned = new Set<string>()

  constructor(warn: GeometryViolationSink) {
    this.#warn = warn
  }

  note(sourceId: string, cause: GeometryCause, height: number): void {
    if (!Number.isFinite(height)) return
    const before = this.#seen.get(sourceId)
    this.#seen.set(sourceId, height)
    if (before === undefined || cause === 'user-toggle') return
    const shrink = before - height
    if (shrink <= 0.5) return
    this.#flag(sourceId, '上过屏的东西变矮了,而这一下不是人点的', {
      sourceId, cause, before, after: height, shrinkPx: Number(shrink.toFixed(2)),
    })
  }

  settle(sourceId: string, deltaH: number): void {
    if (!Number.isFinite(deltaH)) return
    if (Math.abs(deltaH) <= 0.5) return
    this.#flag(`${sourceId}:settle`, '落定那一帧几何上不许有变化', {
      sourceId, cause: 'settle' satisfies GeometryCause, deltaH: Number(deltaH.toFixed(2)),
    })
  }

  noteFrozen(rowId: string, height: number, width: number, cause: GeometryCause | undefined): void {
    if (!Number.isFinite(height) || !Number.isFinite(width)) return
    const before = this.#rows.get(rowId)
    this.#rows.set(rowId, { height, width })
    if (before === undefined || cause === undefined || cause === 'user-toggle') return
    if (Math.abs(width - before.width) > 0.5) return
    const delta = height - before.height
    if (Math.abs(delta) <= 0.5) return
    this.#flag(`${rowId}:frozen`, delta < 0
      ? '冻结线上的一行变矮了,而这一下不是人点的'
      : '冻结线上的一行长高了,而这一下不是人点的', {
      sourceId: rowId, cause, before: before.height, after: height, deltaPx: Number(delta.toFixed(2)),
    })
  }

  reset(): void {
    this.#seen.clear()
    this.#rows.clear()
    this.#warned.clear()
  }

  get warned(): readonly string[] {
    return [...this.#warned]
  }

  #flag(key: string, message: string, fields: Record<string, unknown>): void {
    if (this.#warned.has(key)) return
    this.#warned.add(key)
    this.#warn(message, fields)
  }
}
