import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { openPty, type PtyExit, type PtyHandle, type PtyOptions } from './process-pty.js'

export { BackgroundCommands, BACKGROUND_OUTPUT_SIGNAL } from './process-background.js'
export type { BackgroundCommandsOptions, BackgroundExit, BackgroundLaunch, BackgroundLog, BackgroundStarted } from './process-background.js'
export { backgroundRoutes } from './process-routes.js'
export { commandProgram } from './process-program.js'
export { COMMAND_HANDLE_KIND, commandHandleSource, commandRef } from './process-handle.js'
export { openPty } from './process-pty.js'
export type { Pty, PtyExit, PtyHandle, PtyOptions } from './process-pty.js'

export interface SpawnOptions {
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
}

export interface ChildExit {
  readonly code: number | null
  readonly signal: string | null
}

export interface ChildHandle {
  readonly id: number
  readonly pid: number | null
  readonly exited: Promise<ChildExit>
  write(text: string): void
  onLine(listener: (line: string) => void): () => void
  kill(signal?: NodeJS.Signals): void
}

export interface RunOptions {
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
}

export interface RunOutcome {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly stdout: Buffer
  readonly stderr: Buffer
  readonly startError: string | null
  readonly timedOut: boolean
  readonly overflowed: boolean
}

export const PROCESS_RUN_TIMEOUT_MS = 30_000
export const PROCESS_RUN_MAX_OUTPUT_BYTES = 64 * 1024 * 1024
export const PROCESS_RUN_MAX_STDERR_BYTES = 64 * 1024

export interface WorkerHandle {
  readonly id: number
  readonly exited: Promise<number>
  postMessage(value: unknown): void
  onMessage(listener: (value: unknown) => void): () => void
  terminate(): Promise<number>
}

export interface ProcessRow {
  readonly id: number
  readonly owner: string
  readonly kind: 'child' | 'worker' | 'pty'
  readonly pid: number | null
  readonly label: string
}

export interface ProcessesOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly killGraceMs?: number
  readonly groupsFile: string
}

export const PROCESS_KILL_GRACE_MS = 3_000

interface Tracked {
  readonly row: ProcessRow
  readonly stop: () => Promise<void>
}

export class Processes {
  private readonly tracked = new Map<number, Tracked>()
  private readonly groups = new Set<number>()
  private nextId = 1

  constructor(private readonly options: ProcessesOptions) {}

  trackGroup(pgid: number): () => void {
    this.groups.add(pgid)
    this.saveGroups()
    return () => { if (this.groups.delete(pgid)) this.saveGroups() }
  }

  reapLeftoverGroups(): void {
    try {
      const saved = (JSON.parse(readFileSync(this.options.groupsFile, 'utf8')) as { groups: number[] }).groups
      const alive = saved.filter((pgid) => Number.isInteger(pgid) && pgid > 1 && signalGroup(pgid, 0))
      for (const pgid of alive) { signalGroup(pgid, 'SIGKILL'); this.options.log.warn('killed leftover process group', { pgid }) }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.options.log.warn('process group table unreadable', { err })
    }
    this.saveGroups()
  }

  private saveGroups(): void {
    const tmp = `${this.options.groupsFile}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify({ groups: [...this.groups] })}\n`, { mode: 0o600 })
      renameSync(tmp, this.options.groupsFile)
    } catch (err) {
      this.options.log.warn('process group table write failed', { err })
    }
  }

  spawn(owner: string, command: string, args: readonly string[], options: SpawnOptions = {}): ChildHandle {
    const id = this.nextId++
    const child: ChildProcess = spawn(command, [...args], { cwd: options.cwd, env: options.env === undefined ? process.env : { ...process.env, ...options.env }, stdio: ['pipe', 'pipe', 'pipe'] })
    const lineListeners = new Set<(line: string) => void>()
    let buffer = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        for (const listener of lineListeners) listener(line)
        newline = buffer.indexOf('\n')
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => { this.options.log.debug('child stderr', { owner, id, text: chunk.toString('utf8').slice(0, 500) }) })
    const exited = new Promise<ChildExit>((resolve) => {
      child.on('error', (err) => { this.options.log.warn('child failed to start', { owner, id, command, err }) })
      child.on('exit', (code, signal) => {
        if (buffer.length > 0) { for (const listener of lineListeners) listener(buffer); buffer = '' }
        this.tracked.delete(id)
        resolve({ code, signal })
      })
    })
    const stop = async (): Promise<void> => {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill('SIGTERM')
      const cancel = this.options.clock.setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }, this.options.killGraceMs ?? PROCESS_KILL_GRACE_MS)
      await exited
      cancel()
    }
    this.tracked.set(id, { row: { id, owner, kind: 'child', pid: child.pid ?? null, label: [command, ...args].join(' ').slice(0, 120) }, stop })
    return {
      id,
      pid: child.pid ?? null,
      exited,
      write: (text) => { child.stdin?.write(text) },
      onLine: (listener) => { lineListeners.add(listener); return () => { lineListeners.delete(listener) } },
      kill: (signal = 'SIGTERM') => { child.kill(signal) },
    }
  }

  run(owner: string, command: string, args: readonly string[], options: RunOptions = {}): Promise<RunOutcome> {
    const id = this.nextId++
    const maxOutputBytes = options.maxOutputBytes ?? PROCESS_RUN_MAX_OUTPUT_BYTES
    const child: ChildProcess = spawn(command, [...args], { cwd: options.cwd, env: options.env === undefined ? process.env : { ...process.env, ...options.env }, stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let overflowed = false
    let timedOut = false
    const kill = (): void => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }
    child.stdout?.on('data', (chunk: Buffer) => {
      const room = maxOutputBytes - stdoutBytes
      if (room > 0) stdout.push(chunk.subarray(0, room))
      stdoutBytes += chunk.length
      if (stdoutBytes > maxOutputBytes && !overflowed) {
        overflowed = true
        kill()
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      const room = PROCESS_RUN_MAX_STDERR_BYTES - stderrBytes
      if (room > 0) stderr.push(chunk.subarray(0, room))
      stderrBytes += chunk.length
    })
    const cancelTimeout = this.options.clock.setTimeout(() => {
      timedOut = true
      kill()
    }, options.timeoutMs ?? PROCESS_RUN_TIMEOUT_MS)
    const finished = new Promise<RunOutcome>((resolve) => {
      const settle = (exitCode: number | null, signal: string | null, startError: string | null): void => {
        cancelTimeout()
        this.tracked.delete(id)
        resolve({ exitCode, signal, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr), startError, timedOut, overflowed })
      }
      child.on('error', (err) => { if (child.pid === undefined) settle(null, null, err.message) })
      child.on('close', (code, signal) => { if (child.pid !== undefined) settle(code, signal, null) })
    })
    this.tracked.set(id, { row: { id, owner, kind: 'child', pid: child.pid ?? null, label: [command, ...args].join(' ').slice(0, 120) }, stop: async () => { kill(); await finished } })
    return finished
  }

  worker(owner: string, file: string, data?: unknown): WorkerHandle {
    const id = this.nextId++
    const worker = new Worker(file, { workerData: data })
    const listeners = new Set<(value: unknown) => void>()
    worker.on('message', (value) => { for (const listener of listeners) listener(value) })
    worker.on('error', (err) => { this.options.log.warn('worker failed', { owner, id, file, err }) })
    const exited = new Promise<number>((resolve) => {
      worker.on('exit', (code) => {
        this.tracked.delete(id)
        resolve(code)
      })
    })
    const terminate = async (): Promise<number> => {
      await worker.terminate()
      return exited
    }
    this.tracked.set(id, { row: { id, owner, kind: 'worker', pid: null, label: file.slice(-120) }, stop: async () => { await terminate() } })
    return {
      id,
      exited,
      postMessage: (value) => { worker.postMessage(value) },
      onMessage: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      terminate,
    }
  }

  async pty(owner: string, file: string, args: readonly string[], options: PtyOptions): Promise<PtyHandle> {
    const pty = await openPty(file, args, options)
    const id = this.nextId++
    const untrack = this.trackGroup(pty.pid)
    const exited = pty.exited.then((exit) => {
      signalGroup(pty.pid, 'SIGKILL')
      untrack()
      this.tracked.delete(id)
      return exit
    })
    const close = async (): Promise<PtyExit> => {
      if (!this.tracked.has(id)) return exited
      signalGroup(pty.pid, 'SIGHUP')
      const cancel = this.options.clock.setTimeout(() => { signalGroup(pty.pid, 'SIGKILL') }, this.options.killGraceMs ?? PROCESS_KILL_GRACE_MS)
      const exit = await exited
      cancel()
      return exit
    }
    this.tracked.set(id, { row: { id, owner, kind: 'pty', pid: pty.pid, label: [file, ...args].join(' ').slice(0, 120) }, stop: async () => { await close() } })
    return { pid: pty.pid, exited, onData: pty.onData, write: pty.write, resize: pty.resize, close }
  }

  list(owner?: string): ProcessRow[] {
    return [...this.tracked.values()].map((t) => t.row).filter((row) => owner === undefined || row.owner === owner)
  }

  async disposeOwner(owner: string): Promise<void> {
    await Promise.all([...this.tracked.values()].filter((t) => t.row.owner === owner).map((t) => t.stop()))
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.tracked.values()].map((t) => t.stop()))
  }
}

function signalGroup(pgid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pgid, signal)
    return true
  } catch {
    return false
  }
}
