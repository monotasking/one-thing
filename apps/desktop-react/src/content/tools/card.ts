import { MIN_BUSY_MS, STALL_HARD_MS, STALL_SOFT_MS } from '../../components/motion'
import type { ProjectedToolCall, ToolCardEntry, ToolStepModel } from '../model/segments'
import { toolTone } from './status'


export function isLiveStep(step: ToolStepModel): boolean {
  return toolTone(step.row.status) === 'busy'
}

export function stepStartedAt(call: ProjectedToolCall): number | undefined {
  const source = call as { startTime?: number; receivedAt?: number; timestamp?: number }
  return source.startTime ?? source.receivedAt ?? source.timestamp
}

export function stepLiveAt(call: ProjectedToolCall): number | undefined {
  const source = call as { liveAt?: number }
  return source.liveAt ?? stepStartedAt(call)
}

export function silentMsOf(
  call: ProjectedToolCall,
  watchedSince: number,
  now: number,
): number {
  const liveAt = stepLiveAt(call)
  const since = liveAt === undefined ? watchedSince : Math.max(liveAt, watchedSince)
  return Math.max(0, now - since)
}

export type StallLevel = 'none' | 'soft' | 'hard'

export function stallLevel(silentMs: number): StallLevel {
  if (silentMs >= STALL_HARD_MS) return 'hard'
  if (silentMs >= STALL_SOFT_MS) return 'soft'
  return 'none'
}

export function stallSeconds(silentMs: number): number {
  return Math.max(0, Math.floor(silentMs / 1000))
}

export function isBusyRevealed(step: ToolStepModel, now: number): boolean {
  if (!isLiveStep(step)) return true
  const startedAt = stepStartedAt(step.call)
  if (startedAt === undefined) return true
  return now - startedAt >= MIN_BUSY_MS
}

export function pickSlotIndex(
  steps: readonly ToolStepModel[],
  now: number,
  floor = 0,
): number {
  const bottom = Math.max(0, Math.min(floor, steps.length - 1))
  const liveIndex = steps.findIndex(isLiveStep)
  if (liveIndex >= 0 && isBusyRevealed(steps[liveIndex], now)) {
    return Math.max(liveIndex, bottom)
  }
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (!isLiveStep(steps[i])) return Math.max(i, bottom)
  }
  return Math.max(liveIndex >= 0 ? liveIndex : steps.length - 1, bottom)
}

export function pickSlotStep(
  steps: readonly ToolStepModel[],
  now: number,
  floor = 0,
): ToolStepModel | undefined {
  return steps[pickSlotIndex(steps, now, floor)]
}

export function headText(entries: readonly ToolCardEntry[]): string {
  const head = entries.slice(0, HEAD_MAX_ENTRIES)
  const text = head.map(entryText).join(' · ')
  const rest = entries.slice(HEAD_MAX_ENTRIES).reduce((n, entry) => n + entry.count, 0)
  return rest > 0 ? `${text} +${rest}` : text
}

const HEAD_MAX_ENTRIES = 3

function entryText(entry: ToolCardEntry): string {
  if (entry.count > 1) return `${entry.tool} ×${entry.count}`
  const label = entry.row.headLabel
  if (label) return label
  const name = entry.row.name
  return !name || name === entry.tool ? entry.tool : `${entry.tool} ${name}`
}

export function headIcons(entries: readonly ToolCardEntry[]): string[] {
  const icons: string[] = []
  for (const entry of entries) {
    const icon = entry.row.icon
    if (!icons.includes(icon)) icons.push(icon)
    if (icons.length === HEAD_MAX_ENTRIES) break
  }
  return icons
}



export function stepProgress(step: ToolStepModel): ToolProgress | undefined {
  if (!isLiveStep(step)) return undefined
  return (step.call as { progress?: ToolProgress }).progress
}

export type ToolProgress = NonNullable<ProjectedToolCall['progress']>

export function progressSummary(progress: ToolProgress | undefined): string | undefined {
  if (!progress) return undefined
  const tail = lastLine(progress.outputTail)
  if (tail) return tail
  return progress.message || undefined
}

export function lastLine(text: string | undefined): string | undefined {
  if (!text) return undefined
  const lines = text.replace(/\n+$/, '').split('\n')
  const last = lines[lines.length - 1]?.trim()
  return last || undefined
}

export function cardProgressRatio(steps: readonly ToolStepModel[]): number | undefined {
  for (const step of steps) {
    const ratio = stepProgress(step)?.ratio
    if (typeof ratio === 'number' && Number.isFinite(ratio)) {
      return Math.min(1, Math.max(0, ratio))
    }
  }
  return undefined
}
