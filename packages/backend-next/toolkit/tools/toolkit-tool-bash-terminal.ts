import { promises as fs } from 'node:fs'
import { openPty, type Pty } from '@onething/backend-next/process'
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

export async function spawnBash(ctx: ToolContext, command: string): Promise<Pty> {
  const cwd = ctx.workdir
  if (cwd === null) throw new Error(NO_WORKDIR_REFUSAL)
  if (!(await fs.stat(cwd).then((stat) => stat.isDirectory(), () => false))) throw new Error(`工作目录不在了:${cwd}`)
  return openPty('bash', ['-c', command], { cols: SCREEN_COLUMNS, rows: SCREEN_ROWS, cwd, env: bashEnv() })
}

function bashEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, ...BASH_TERMINAL_ENV }
  delete env.ELECTRON_RUN_AS_NODE
  return env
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
  const exit = await child.exited
  killProcessGroup(child.pid)
  untrack()
  cancelTimer()
  ctx.signal.removeEventListener('abort', onAbort)
  return { screen: await screen.finish(), exitCode: exit.exitCode, signal: exit.signal, timedOut: state.timedOut }
}
