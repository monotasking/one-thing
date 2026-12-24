import type { CallFact } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'

export const CALLS_PER_SESSION_LIMIT = 20

export const CALL_FINISH_GATHER_MS = 50

export interface CallEnding {
  readonly ok: boolean
  readonly code: number | null
  readonly summary: string
}

export interface CallEnd {
  readonly outcome: 'completed' | 'failed' | 'stopped'
  readonly code: number | null
  readonly summary: string | null
}

export interface DetachedCall {
  readonly sessionId: string
  readonly number: number
  readonly label: string
  readonly toolId: string
  readonly branchId: string
  readonly outputFile: string
  readonly startedAt: number
  readonly state: 'running' | 'queued' | 'ended'
  readonly end: CallEnd | null
  readonly endedAt: number | null
}

export interface CallLaunch {
  readonly sessionId: string
  readonly number: number
  readonly label: string
  readonly toolId: string
  readonly branchId: string
  readonly outputFile: string
  readonly startedAt: number
  readonly queued: boolean
  readonly ending: Promise<CallEnding>
  stop(): void
  remove(): Promise<void>
}

export interface DetachedCallsOptions {
  readonly clock: Clock
  readonly log: Logger
}

interface Entry {
  row: DetachedCall
  readonly launch: CallLaunch
  readonly settled: Promise<void>
  stopped: boolean
}

export class DetachedCalls {
  private readonly bySession = new Map<string, Map<number, Entry>>()
  private readonly changeListeners = new Set<(sessionId: string) => void>()
  private readonly finishListeners = new Set<(calls: readonly DetachedCall[]) => void>()
  private readonly gathering = new Map<string, DetachedCall[]>()

  constructor(private readonly options: DetachedCallsOptions) {}

  running(sessionId: string): number {
    return [...(this.bySession.get(sessionId)?.values() ?? [])].filter((entry) => entry.row.state !== 'ended').length
  }

  add(launch: CallLaunch): { started(): void } {
    const { sessionId, number } = launch
    const row: DetachedCall = {
      sessionId, number, label: launch.label, toolId: launch.toolId, branchId: launch.branchId, outputFile: launch.outputFile,
      startedAt: launch.startedAt, state: launch.queued ? 'queued' : 'running', end: null, endedAt: null,
    }
    const entry: Entry = { row, launch, stopped: false, settled: launch.ending.then((ending) => { this.markEnded(entry, ending) }) }
    const entries = this.bySession.get(sessionId) ?? new Map<number, Entry>()
    entries.set(number, entry)
    this.bySession.set(sessionId, entries)
    this.changed(sessionId)
    return {
      started: () => {
        if (entry.row.state !== 'queued') return
        entry.row = { ...entry.row, state: 'running' }
        this.changed(sessionId)
      },
    }
  }

  list(sessionId?: string): DetachedCall[] {
    const sessions = sessionId === undefined ? [...this.bySession.keys()].sort() : [sessionId]
    return sessions.flatMap((id) => [...(this.bySession.get(id)?.values() ?? [])].map((entry) => entry.row).sort((a, b) => a.number - b.number))
  }

  find(sessionId: string, number: number): DetachedCall | null {
    return this.bySession.get(sessionId)?.get(number)?.row ?? null
  }

  facts(sessionId: string): CallFact[] {
    const now = this.options.clock.now()
    return this.list(sessionId).map((row) => ({
      number: row.number, label: row.label, toolId: row.toolId, state: row.state,
      runningMinutes: row.state === 'ended' ? null : Math.floor((now - row.startedAt) / 60_000),
      ending: row.end === null ? null : row.end.summary ?? row.end.outcome,
    }))
  }

  async stop(sessionId: string, number: number): Promise<{ readonly stopped: boolean; readonly call: DetachedCall } | null> {
    const entry = this.bySession.get(sessionId)?.get(number)
    if (entry === undefined) return null
    if (entry.row.state === 'ended') return { stopped: false, call: entry.row }
    this.kill(entry)
    await entry.settled
    return { stopped: true, call: entry.row }
  }

  async stopAll(sessionId: string): Promise<number> {
    const live = [...(this.bySession.get(sessionId)?.values() ?? [])].filter((entry) => entry.row.state !== 'ended')
    for (const entry of live) this.kill(entry)
    await Promise.all(live.map((entry) => entry.settled))
    return live.length
  }

  async clear(sessionId: string): Promise<number> {
    const entries = [...(this.bySession.get(sessionId)?.values() ?? [])].filter((entry) => entry.row.state === 'ended')
    await this.removeEntries(sessionId, entries)
    return entries.length
  }

  async forgetSession(sessionId: string): Promise<void> {
    const entries = [...(this.bySession.get(sessionId)?.values() ?? [])]
    await this.stopAll(sessionId)
    this.gathering.delete(sessionId)
    await this.removeEntries(sessionId, entries)
  }

  onChanged(listener: (sessionId: string) => void): () => void {
    this.changeListeners.add(listener)
    return () => { this.changeListeners.delete(listener) }
  }

  onFinished(listener: (calls: readonly DetachedCall[]) => void): () => void {
    this.finishListeners.add(listener)
    return () => { this.finishListeners.delete(listener) }
  }

  async dispose(): Promise<void> {
    const entries = [...this.bySession.values()].flatMap((each) => [...each.values()])
    for (const entry of entries) if (entry.row.state !== 'ended') this.kill(entry)
    this.finishListeners.clear()
    await Promise.all(entries.map((entry) => entry.settled))
    this.changeListeners.clear()
  }

  private kill(entry: Entry): void {
    entry.stopped = true
    entry.launch.stop()
  }

  private async removeEntries(sessionId: string, entries: readonly Entry[]): Promise<void> {
    const kept = this.bySession.get(sessionId)
    for (const entry of entries) kept?.delete(entry.row.number)
    if (kept?.size === 0) this.bySession.delete(sessionId)
    await Promise.all(entries.map((entry) => entry.launch.remove().catch((err: unknown) => {
      this.options.log.warn('detached call output could not be removed', { sessionId, number: entry.row.number, err })
    })))
    if (entries.length > 0) this.changed(sessionId)
  }

  private markEnded(entry: Entry, ending: CallEnding): void {
    const end: CallEnd = entry.stopped
      ? { outcome: 'stopped', code: ending.code, summary: null }
      : { outcome: ending.ok && (ending.code === null || ending.code === 0) ? 'completed' : 'failed', code: ending.code, summary: ending.summary }
    entry.row = { ...entry.row, state: 'ended', end, endedAt: this.options.clock.now() }
    const { sessionId, number } = entry.row
    if (this.bySession.get(sessionId)?.get(number) !== entry) return
    this.changed(sessionId)
    if (!entry.stopped) this.gather(entry.row)
  }

  private gather(call: DetachedCall): void {
    const waiting = this.gathering.get(call.sessionId)
    if (waiting !== undefined) {
      waiting.push(call)
      return
    }
    this.gathering.set(call.sessionId, [call])
    this.options.clock.setTimeout(() => {
      const calls = this.gathering.get(call.sessionId)
      this.gathering.delete(call.sessionId)
      if (calls === undefined) return
      for (const listener of this.finishListeners) listener(calls)
    }, CALL_FINISH_GATHER_MS)
  }

  private changed(sessionId: string): void {
    for (const listener of this.changeListeners) listener(sessionId)
  }
}
