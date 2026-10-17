import { spawn, type ChildProcess } from 'node:child_process'
import { Worker } from 'node:worker_threads'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'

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
  readonly kind: 'child' | 'worker'
  readonly pid: number | null
  readonly label: string
}

export interface ProcessesOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly killGraceMs?: number
}

export const PROCESS_KILL_GRACE_MS = 3_000

interface Tracked {
  readonly row: ProcessRow
  readonly stop: () => Promise<void>
}

export class Processes {
  private readonly tracked = new Map<number, Tracked>()
  private nextId = 1

  constructor(private readonly options: ProcessesOptions) {}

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
