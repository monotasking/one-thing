import { promises as fs } from 'node:fs'
import { constants } from 'node:os'
import type { IPty } from 'node-pty'
import { killProcessGroup } from '../toolkit-process-tool.js'
import { NO_WORKDIR_REFUSAL, type ToolContext } from '../toolkit-tool.js'
import { BashScreen, SCREEN_COLUMNS, SCREEN_ROWS, type ScreenText } from './toolkit-tool-bash-screen.js'

export const BASH_TERMINAL_ENV = { TERM: 'xterm-256color', PAGER: 'cat', GIT_PAGER: 'cat' } as const

export interface TerminalOutcome {
  readonly screen: ScreenText
  readonly exitCode: number
  readonly signal: string | null
  readonly timedOut: boolean
}

const nativeModules: { pty?: Promise<typeof import('node-pty')> } = {}

function nodePty(): Promise<typeof import('node-pty')> {
  nativeModules.pty ??= import('node-pty')
  return nativeModules.pty
}

export async function spawnBash(ctx: ToolContext, command: string): Promise<IPty> {
  const cwd = ctx.workdir
  if (cwd === null) throw new Error(NO_WORKDIR_REFUSAL)
  if (!(await fs.stat(cwd).then((stat) => stat.isDirectory(), () => false))) throw new Error(`工作目录不在了:${cwd}`)
  const pty = await nodePty()
  return pty.spawn('bash', ['-c', command], { name: BASH_TERMINAL_ENV.TERM, cols: SCREEN_COLUMNS, rows: SCREEN_ROWS, cwd, env: { ...process.env, ...BASH_TERMINAL_ENV } })
}

export async function runInTerminal(ctx: ToolContext, command: string, timeoutMs: number): Promise<TerminalOutcome> {
  const child = await spawnBash(ctx, command)
  const screen = new BashScreen()
  const untrack = ctx.processGroups.track(child.pid)
  const state = { timedOut: false }
  child.onData((data) => {
    ctx.liveOutput(data)
    screen.write(data)
  })
  const cancelTimer = ctx.clock.setTimeout(() => { state.timedOut = true; killProcessGroup(child.pid) }, timeoutMs)
  const onAbort = (): void => { killProcessGroup(child.pid) }
  ctx.signal.addEventListener('abort', onAbort, { once: true })
  if (ctx.signal.aborted) onAbort()
  const exit = await new Promise<{ exitCode: number; signal?: number }>((resolve) => { child.onExit(resolve) })
  killProcessGroup(child.pid)
  untrack()
  cancelTimer()
  ctx.signal.removeEventListener('abort', onAbort)
  return { screen: await screen.finish(), exitCode: exit.exitCode, signal: signalName(exit.signal), timedOut: state.timedOut }
}

export function signalName(signal: number | undefined): string | null {
  if (signal === undefined || signal === 0) return null
  return Object.entries(constants.signals).find(([, value]) => value === signal)?.[0] ?? String(signal)
}
