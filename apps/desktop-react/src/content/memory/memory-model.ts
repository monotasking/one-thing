import type { MemoryHolderReport, MemoryProcessSample, MemoryReportResponse } from '@shared/ipc/memory'
import type { StatusDotTone } from '../../ui/StatusDot'
import type { MessageKey } from '../../i18n'


export const MEMORY_POLL_MS = 2000

export const MEMORY_HISTORY_POINTS = 150


export function pressureTone(report: Pick<MemoryReportResponse, 'totalBytes' | 'budget'>): StatusDotTone {
  const total = report.totalBytes
  if (total === null) return 'idle'
  if (total >= report.budget.hardBytes) return 'bad'
  if (total >= report.budget.softBytes) return 'warn'
  return 'ok'
}

export function pressureLabelKey(tone: StatusDotTone): MessageKey {
  if (tone === 'bad') return 'memory.pressureHard'
  if (tone === 'warn') return 'memory.pressureSoft'
  if (tone === 'ok') return 'memory.pressureOk'
  return 'memory.pressureUnknown'
}

export interface MeterScale {
  max: number
  fill: number | undefined
  soft: number
  hard: number
}

export function meterScale(report: Pick<MemoryReportResponse, 'totalBytes' | 'budget'>): MeterScale {
  const { softBytes, hardBytes } = report.budget
  const total = report.totalBytes
  const max = Math.max(hardBytes * 1.2, (total ?? 0) * 1.05, 1)
  return {
    max,
    fill: total === null ? undefined : total / max,
    soft: softBytes / max,
    hard: hardBytes / max,
  }
}


export type MemoryCategory = 'core' | 'ui' | 'web' | 'system'

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = ['core', 'ui', 'web', 'system']

export function categoryOf(kind: MemoryProcessSample['kind']): MemoryCategory {
  if (kind === 'main') return 'core'
  if (kind === 'renderer') return 'ui'
  if (kind === 'browser') return 'web'
  return 'system'
}

const CATEGORY_KEYS: Record<MemoryCategory, MessageKey> = {
  core: 'memory.catCore',
  ui: 'memory.catUi',
  web: 'memory.catWeb',
  system: 'memory.catSystem',
}

const CATEGORY_HINT_KEYS: Record<MemoryCategory, MessageKey> = {
  core: 'memory.catCoreHint',
  ui: 'memory.catUiHint',
  web: 'memory.catWebHint',
  system: 'memory.catSystemHint',
}

export function categoryLabelKey(category: MemoryCategory): MessageKey { return CATEGORY_KEYS[category] }
export function categoryHintKey(category: MemoryCategory): MessageKey { return CATEGORY_HINT_KEYS[category] }

export function categoryColorVar(category: MemoryCategory): string {
  return `var(--viz-${MEMORY_CATEGORIES.indexOf(category) + 1})`
}

export interface CategoryGroup {
  category: MemoryCategory
  bytes: number
  share: number
  processes: MemoryProcessSample[]
}

export function groupByCategory(rows: readonly MemoryProcessSample[]): CategoryGroup[] {
  const measured = rows.reduce((sum, row) => sum + (row.bytes ?? 0), 0)
  return MEMORY_CATEGORIES.flatMap(category => {
    const processes = sortProcesses(rows.filter(row => categoryOf(row.kind) === category))
    if (processes.length === 0) return []
    const bytes = processes.reduce((sum, row) => sum + (row.bytes ?? 0), 0)
    return [{ category, bytes, share: measured > 0 ? bytes / measured : 0, processes }]
  })
}

export function sortProcesses(rows: readonly MemoryProcessSample[]): MemoryProcessSample[] {
  return [...rows].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1))
}

export function formatShare(share: number): string {
  if (share > 0 && share < 0.01) return '<1%'
  return `${Math.round(share * 100)}%`
}


export interface MemorySample { at: number; bytes: number }

export function appendSample(history: readonly MemorySample[], sample: MemorySample, limit = MEMORY_HISTORY_POINTS): MemorySample[] {
  if (history.length > 0 && history[history.length - 1].at === sample.at) return history as MemorySample[]
  const next = [...history, sample]
  return next.length > limit ? next.slice(next.length - limit) : next
}

export interface TrendGeometry {
  points: Array<{ x: number; y: number; sample: MemorySample }>
  line: string
  softY: number
  hardY: number
  yMin: number
  yMax: number
}

export function trendGeometry(
  history: readonly MemorySample[],
  budget: MemoryReportResponse['budget'],
  width: number,
  height: number,
): TrendGeometry | undefined {
  if (history.length < 2 || width <= 0 || height <= 0) return undefined
  const values = history.map(sample => sample.bytes)
  const lo = Math.min(budget.softBytes, ...values)
  const hi = Math.max(budget.hardBytes, ...values)
  const pad = Math.max((hi - lo) * 0.1, 1)
  const yMin = Math.max(0, lo - pad)
  const yMax = hi + pad
  const t0 = history[0].at
  const span = Math.max(1, history[history.length - 1].at - t0)
  const yOf = (bytes: number): number => height - ((bytes - yMin) / (yMax - yMin)) * height
  const points = history.map(sample => ({ x: ((sample.at - t0) / span) * width, y: yOf(sample.bytes), sample }))
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  return { points, line, softY: yOf(budget.softBytes), hardY: yOf(budget.hardBytes), yMin, yMax }
}

export function nearestIndex(xs: readonly number[], x: number): number {
  let best = 0
  for (let i = 1; i < xs.length; i++) {
    if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i
  }
  return best
}


const UNIT_KEYS: Record<string, MessageKey> = {
  sessions: 'memory.unitSessions',
  events: 'memory.unitEvents',
  views: 'memory.unitViews',
}

export function holderUnitKey(unit: string): MessageKey | undefined {
  return UNIT_KEYS[unit]
}

const DETAIL_KEYS: Record<string, MessageKey> = {
  sessions: 'memory.detailSessions',
  capacityPerSession: 'memory.detailCapacityPerSession',
  idle: 'memory.detailIdle',
  protected: 'memory.detailProtected',
  tabs: 'memory.detailTabs',
  hidden: 'memory.detailHidden',
  audible: 'memory.detailAudible',
  hibernated: 'memory.detailHibernated',
}

export function holderDetailParts(holder: Pick<MemoryHolderReport, 'detail'>): Array<{ key: MessageKey; value: number | string }> {
  return Object.entries(holder.detail ?? {}).flatMap(([raw, value]) => {
    const key = DETAIL_KEYS[raw]
    if (!key || value === 0 || value === false) return []
    return [{ key, value: typeof value === 'boolean' ? String(value) : value }]
  })
}

export function holderFill(holder: Pick<MemoryHolderReport, 'entries' | 'limit'>): number | undefined {
  const limit = holder.limit?.entries
  if (limit === undefined || limit <= 0) return undefined
  return Math.min(1, holder.entries / limit)
}
