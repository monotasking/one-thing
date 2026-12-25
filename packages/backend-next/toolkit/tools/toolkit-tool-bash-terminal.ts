import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Clock } from '@onething/backend-next/clock'
import type { Pty } from '@onething/backend-next/process'
import { killProcessGroup } from '../toolkit-process-group.js'
import { BashScreen, SCREEN_COLUMNS, SCREEN_ROWS, type ScreenText } from './toolkit-tool-bash-screen.js'

export const BASH_TERMINAL_ENV = { TERM: 'xterm-256color', PAGER: 'cat', GIT_PAGER: 'cat', COLUMNS: String(SCREEN_COLUMNS), LINES: String(SCREEN_ROWS) } as const

export const BASH_PIPE_DRAIN_MS = 2_000

export interface ShellPlace {
  readonly cwd: string
  readonly clock: Clock
  readonly signal: AbortSignal
  readonly processGroups: { track(pgid: number): () => void }
  readonly env: Readonly<Record<string, string>>
  readonly binDir: string | null
  output(text: string): void
}

export interface TerminalOutcome {
  readonly screen: ScreenText
  readonly exitCode: number
  readonly signal: string | null
}

export type BashChild = Pick<Pty, 'pid' | 'exited' | 'onData'>

export async function spawnBash({ cwd, clock, env, binDir }: Pick<ShellPlace, 'cwd' | 'clock' | 'env' | 'binDir'>, command: string): Promise<BashChild> {
  if (!(await fs.stat(cwd).then((stat) => stat.isDirectory(), () => false))) throw new Error(`工作目录不在了:${cwd}`)
  const child = spawn('bash', ['-c', command], { cwd, env: bashEnv(env, binDir), stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve).once('error', reject) })
  const pid = child.pid as number
  const listeners = new Set<(text: string) => void>()
  const emit = (chunk: string): void => {
    const text = chunk.replaceAll('\n', '\r\n')
    for (const listener of listeners) listener(text)
  }
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8')
    stream.on('data', emit)
  }
  const closed = new Promise<void>((resolve) => { child.once('close', () => { resolve() }) })
  const exited = new Promise<Awaited<Pty['exited']>>((resolve) => {
    child.once('exit', (code, signal) => {
      killProcessGroup(pid)
      const cancel = clock.setTimeout(() => { child.stdout.destroy(); child.stderr.destroy() }, BASH_PIPE_DRAIN_MS)
      void closed.then(() => {
        cancel()
        resolve({ exitCode: code ?? 0, signal })
      })
    })
  })
  return {
    pid,
    exited,
    onData: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

function bashEnv(added: Readonly<Record<string, string>>, binDir: string | null): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, ...BASH_TERMINAL_ENV, ...added }
  if (binDir !== null) env.PATH = [binDir, process.env.PATH ?? ''].join(path.delimiter)
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

export async function runInTerminal(place: ShellPlace, command: string): Promise<TerminalOutcome> {
  const child = await spawnBash(place, command)
  const screen = new BashScreen()
  const untrack = place.processGroups.track(child.pid)
  child.onData((data) => {
    place.output(data)
    screen.write(data)
  })
  const onAbort = (): void => { killProcessGroup(child.pid) }
  place.signal.addEventListener('abort', onAbort, { once: true })
  if (place.signal.aborted) onAbort()
  const exit = await child.exited
  killProcessGroup(child.pid)
  untrack()
  place.signal.removeEventListener('abort', onAbort)
  return { screen: await screen.finish(), exitCode: exit.exitCode, signal: exit.signal }
}
