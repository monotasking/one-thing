import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import type { Pty } from '@onething/backend-next/process'
import { killProcessGroup } from '../toolkit-process-tool.js'
import { NO_WORKDIR_REFUSAL, type ToolContext } from '../toolkit-tool.js'
import { BashScreen, SCREEN_COLUMNS, SCREEN_ROWS, type ScreenText } from './toolkit-tool-bash-screen.js'

export const BASH_TERMINAL_ENV = { TERM: 'xterm-256color', PAGER: 'cat', GIT_PAGER: 'cat', COLUMNS: String(SCREEN_COLUMNS), LINES: String(SCREEN_ROWS) } as const

/** bash 自己退出后,等它进程组里剩下的进程被杀、管道关上的最长时间;过了就不等了(`setsid` 逃出组的进程还攥着管道时)。 */
export const BASH_PIPE_DRAIN_MS = 2_000

export interface TerminalOutcome {
  readonly screen: ScreenText
  readonly exitCode: number
  readonly signal: string | null
  readonly timedOut: boolean
}

export type BashChild = Pick<Pty, 'pid' | 'exited' | 'onData'>

/**
 * 管道跑 `bash -c`,不开伪终端(10-28:node-pty 1.1.0 在 macOS 每起一次漏一个 `/dev/ptmx`,跑满系统上限 511 后全报
 * `posix_spawnp failed.`)。自成进程组;`\n` 照 tty 的 onlcr 换成 `\r\n`;bash 退出即整组杀掉,等管道关上再交 `exited`。
 */
export async function spawnBash(ctx: ToolContext, command: string): Promise<BashChild> {
  const cwd = ctx.workdir
  if (cwd === null) throw new Error(NO_WORKDIR_REFUSAL)
  if (!(await fs.stat(cwd).then((stat) => stat.isDirectory(), () => false))) throw new Error(`工作目录不在了:${cwd}`)
  const child = spawn('bash', ['-c', command], { cwd, env: bashEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true })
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
      const cancel = ctx.clock.setTimeout(() => { child.stdout.destroy(); child.stderr.destroy() }, BASH_PIPE_DRAIN_MS)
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
