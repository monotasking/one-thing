import { promises as fs } from 'node:fs'
import type { BackgroundCommand } from '@onething/contract/background'
import { ContractError } from '@onething/contract/contract-define'
import type { BackgroundCommandFact } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { SignalBatch, type SignalBus } from '@onething/backend-next/signal'

export const BACKGROUND_OUTPUT_SIGNAL = 'background.output'

export interface BackgroundExit {
  readonly exitCode: number | null
  readonly signal: string | null
}

export interface BackgroundLaunch {
  readonly sessionId: string
  readonly command: string
  readonly pid: number
  readonly outputFileOf: (number: number) => string
  readonly exited: Promise<BackgroundExit>
  kill(): void
}

export interface BackgroundStarted {
  readonly number: number
  readonly outputFile: string
  output(text: string): void
}

export interface BackgroundCommandsOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly signals: SignalBus
}

interface Entry {
  row: BackgroundCommand
  readonly launch: BackgroundLaunch
  readonly output: SignalBatch<{ sessionId: string; number: number }>
  readonly settled: Promise<void>
}

export class BackgroundCommands {
  private readonly bySession = new Map<string, Map<number, Entry>>()
  private readonly lastNumber = new Map<string, number>()
  private readonly listeners = new Set<(sessionId: string) => void>()

  constructor(private readonly options: BackgroundCommandsOptions) {}

  start(launch: BackgroundLaunch): BackgroundStarted {
    const { sessionId } = launch
    const number = (this.lastNumber.get(sessionId) ?? 0) + 1
    this.lastNumber.set(sessionId, number)
    const outputFile = launch.outputFileOf(number)
    const output = new SignalBatch(this.options.signals, this.options.clock, BACKGROUND_OUTPUT_SIGNAL, { sessionId, number })
    const row: BackgroundCommand = {
      sessionId, number, command: launch.command, pid: launch.pid, outputFile, startedAt: this.options.clock.now(),
      status: 'running', exitCode: null, signal: null, endedAt: null,
    }
    const entry: Entry = { row, launch, output, settled: launch.exited.then((exit) => { this.markExited(entry, exit) }) }
    const entries = this.bySession.get(sessionId) ?? new Map<number, Entry>()
    entries.set(number, entry)
    this.bySession.set(sessionId, entries)
    this.changed(sessionId)
    return { number, outputFile, output: (text) => { output.write(text) } }
  }

  list(sessionId?: string): BackgroundCommand[] {
    const sessions = sessionId === undefined ? [...this.bySession.keys()].sort() : [sessionId]
    return sessions.flatMap((id) => [...(this.bySession.get(id)?.values() ?? [])].map((entry) => entry.row).sort((a, b) => a.number - b.number))
  }

  facts(sessionId: string): BackgroundCommandFact[] {
    const now = this.options.clock.now()
    return this.list(sessionId).map((row) => ({
      number: row.number, command: row.command, pid: row.pid, outputFile: row.outputFile, running: row.status === 'running',
      runningMinutes: row.status === 'running' ? Math.floor((now - row.startedAt) / 60_000) : null, exitCode: row.exitCode, signal: row.signal,
    }))
  }

  async stop(sessionId: string, number: number): Promise<{ stopped: boolean; command: BackgroundCommand }> {
    const entry = this.bySession.get(sessionId)?.get(number)
    if (entry === undefined) throw new ContractError('BACKGROUND_NOT_FOUND', `会话 ${sessionId} 没有编号 ${number} 的后台命令`)
    if (entry.row.status === 'exited') return { stopped: false, command: entry.row }
    entry.launch.kill()
    await entry.settled
    return { stopped: true, command: entry.row }
  }

  async clear(sessionId: string, exitedOnly = false): Promise<{ stopped: number; removed: number }> {
    const kept = this.bySession.get(sessionId)
    const entries = [...(kept?.values() ?? [])].filter((entry) => !exitedOnly || entry.row.status === 'exited')
    const running = entries.filter((entry) => entry.row.status === 'running')
    for (const entry of running) entry.launch.kill()
    await Promise.all(running.map((entry) => entry.settled))
    for (const entry of entries) kept?.delete(entry.row.number)
    if (kept?.size === 0) this.bySession.delete(sessionId)
    await Promise.all(entries.map((entry) => fs.rm(entry.row.outputFile, { force: true }).catch((err: unknown) => {
      this.options.log.warn('background output file could not be removed', { sessionId, number: entry.row.number, err })
    })))
    if (entries.length > 0) this.changed(sessionId)
    return { stopped: running.length, removed: entries.length }
  }

  async forgetSession(sessionId: string): Promise<void> {
    await this.clear(sessionId)
    this.lastNumber.delete(sessionId)
  }

  onChanged(listener: (sessionId: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async dispose(): Promise<void> {
    const entries = [...this.bySession.values()].flatMap((entries) => [...entries.values()])
    for (const entry of entries) if (entry.row.status === 'running') entry.launch.kill()
    await Promise.all(entries.map((entry) => entry.settled))
    this.listeners.clear()
  }

  private markExited(entry: Entry, exit: BackgroundExit): void {
    entry.output.flush()
    entry.row = { ...entry.row, status: 'exited', exitCode: exit.exitCode, signal: exit.signal, endedAt: this.options.clock.now() }
    if (this.bySession.get(entry.row.sessionId)?.get(entry.row.number) === entry) this.changed(entry.row.sessionId)
  }

  private changed(sessionId: string): void {
    for (const listener of this.listeners) listener(sessionId)
  }
}
