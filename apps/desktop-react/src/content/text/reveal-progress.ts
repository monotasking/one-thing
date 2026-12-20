import { createContext, useContext, useLayoutEffect } from 'react'
import { currentMotionTier } from '../../components/motion'
import type { SegmentModel } from '../model/segments'

interface Progress {
  started: boolean
  through: number
}

export class RevealProgress {
  private readonly entries = new Map<string, Progress>()
  private readonly listeners = new Set<() => void>()
  private version = 0

  constructor(private readonly alreadyThere: ReadonlySet<string>) {}

  fromStart(key: string): boolean {
    return !this.alreadyThere.has(key)
  }

  report(key: string, started: boolean, through: number): void {
    const before = this.entries.get(key)
    if (before?.started === started && before.through === through) return
    this.entries.set(key, { started, through })
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }

  isBehind(key: string, segment: SegmentModel): boolean {
    const length = revealLength(segment)
    if (length === undefined) return false
    const entry = this.entries.get(key)
    if (entry !== undefined) return entry.through < length
    return isLiveText(segment) && this.fromStart(key)
  }

  isUnstarted(key: string, segment: SegmentModel): boolean {
    if (revealLength(segment) === undefined) return false
    const entry = this.entries.get(key)
    if (entry !== undefined) return !entry.started
    return isLiveText(segment) && this.fromStart(key)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getVersion = (): number => this.version
}

function isLiveText(segment: SegmentModel): boolean {
  return segment.kind === 'rich-text' && segment.live === true
}

function revealLength(segment: SegmentModel): number | undefined {
  if (currentMotionTier() === 'none') return undefined
  return segment.kind === 'rich-text' ? segment.text?.length : undefined
}

export const RevealProgressContext = createContext<RevealProgress | null>(null)

export function useRevealProgress(): RevealProgress | null {
  return useContext(RevealProgressContext)
}

export function useReportReveal(
  progress: RevealProgress | null,
  key: string,
  state: { flowing: boolean; started: boolean; caughtUp: boolean; length: number },
): void {
  const { flowing, started, caughtUp, length } = state
  useLayoutEffect(() => {
    if (progress === null || !flowing) return
    if (caughtUp) progress.report(key, started || length === 0, length)
    else if (started) progress.report(key, true, -1)
  }, [progress, key, flowing, started, caughtUp, length])
}
