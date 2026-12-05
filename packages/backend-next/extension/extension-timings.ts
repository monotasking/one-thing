import type { ExtensionSurface } from './extension-health.js'

const SLOW_WITHOUT_BUDGET_MS = 1_000

export interface ExtensionTimingSample {
  readonly id: string
  readonly surface: ExtensionSurface
  readonly budgetMs: number
  readonly ms: number
  readonly waitMs: number | null
  readonly overBudget: boolean
}

export interface ExtensionTimingRow {
  readonly id: string
  readonly surface: ExtensionSurface
  readonly budgetMs: number | null
  readonly calls: number
  readonly totalMs: number
  readonly maxMs: number
  readonly lastMs: number
  readonly overBudget: number
  readonly waitTotalMs: number | null
  readonly waitMaxMs: number | null
}

interface TimingEntry {
  readonly budgetMs: number
  calls: number
  totalMs: number
  maxMs: number
  lastMs: number
  overBudget: number
  waitTotalMs: number | null
  waitMaxMs: number | null
}

export function slowThresholdMs(budgetMs: number): number {
  return Number.isFinite(budgetMs) ? budgetMs / 2 : SLOW_WITHOUT_BUDGET_MS
}

export function roundMs(ms: number): number {
  return Math.round(ms * 100) / 100
}

export class ExtensionTimings {
  private readonly entries = new Map<string, Map<ExtensionSurface, TimingEntry>>()

  record(sample: ExtensionTimingSample): void {
    const surfaces = this.entries.get(sample.id) ?? new Map<ExtensionSurface, TimingEntry>()
    this.entries.set(sample.id, surfaces)
    const entry = surfaces.get(sample.surface) ?? { budgetMs: sample.budgetMs, calls: 0, totalMs: 0, maxMs: 0, lastMs: 0, overBudget: 0, waitTotalMs: null, waitMaxMs: null }
    surfaces.set(sample.surface, entry)
    entry.calls += 1
    entry.totalMs += sample.ms
    entry.maxMs = Math.max(entry.maxMs, sample.ms)
    entry.lastMs = sample.ms
    if (sample.overBudget) entry.overBudget += 1
    if (sample.waitMs !== null) {
      entry.waitTotalMs = (entry.waitTotalMs ?? 0) + sample.waitMs
      entry.waitMaxMs = Math.max(entry.waitMaxMs ?? 0, sample.waitMs)
    }
  }

  rows(): ExtensionTimingRow[] {
    const rows: ExtensionTimingRow[] = []
    for (const [id, surfaces] of this.entries) {
      for (const [surface, entry] of surfaces) {
        rows.push({
          id,
          surface,
          budgetMs: Number.isFinite(entry.budgetMs) ? entry.budgetMs : null,
          calls: entry.calls,
          totalMs: roundMs(entry.totalMs),
          maxMs: roundMs(entry.maxMs),
          lastMs: roundMs(entry.lastMs),
          overBudget: entry.overBudget,
          waitTotalMs: entry.waitTotalMs === null ? null : roundMs(entry.waitTotalMs),
          waitMaxMs: entry.waitMaxMs === null ? null : roundMs(entry.waitMaxMs),
        })
      }
    }
    return rows.sort((a, b) => b.totalMs - a.totalMs || a.id.localeCompare(b.id) || a.surface.localeCompare(b.surface))
  }
}
