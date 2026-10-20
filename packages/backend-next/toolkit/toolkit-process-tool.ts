import { spawn } from 'node:child_process'
import { NO_WORKDIR_REFUSAL, Tool, type ToolContext } from './toolkit-tool.js'

export const PROCESS_TOOL_OUTPUT_LIMIT_BYTES = 200 * 1024

export interface ProcessOutcome {
  readonly output: string
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  readonly truncated: boolean
  readonly timedOut: boolean
  readonly spawnError: string | null
  readonly blocked: readonly string[]
}

type ShellOutcome = Omit<ProcessOutcome, 'blocked'>

export abstract class ProcessTool<Args> extends Tool<Args> {
  override refusal(workdir: string | null): string | null {
    return workdir === null ? NO_WORKDIR_REFUSAL : null
  }

  protected async spawnShell(ctx: ToolContext, command: string, timeoutMs: number, sandboxed: boolean): Promise<ProcessOutcome> {
    const cwd = ctx.workdir
    if (cwd === null) throw new Error(NO_WORKDIR_REFUSAL)
    const entered = sandboxed ? await ctx.sandbox.enter(command) : null
    const outcome = await this.runShell(ctx, cwd, entered?.command ?? command, timeoutMs)
    const failed = outcome.code !== 0 || outcome.signal !== null || outcome.spawnError !== null
    return { ...outcome, blocked: entered === null ? [] : await entered.finished(failed) }
  }

  private runShell(ctx: ToolContext, cwd: string, command: string, timeoutMs: number): Promise<ShellOutcome> {
    return new Promise((resolve) => {
      const child = spawn('bash', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
      const untrack = child.pid === undefined ? () => {} : ctx.processGroups.track(child.pid)
      let output = ''
      let truncated = false
      let timedOut = false
      let settled = false
      const collect = (chunk: Buffer): void => {
        if (output.length >= PROCESS_TOOL_OUTPUT_LIMIT_BYTES) { truncated = true; return }
        output += chunk.toString('utf8')
      }
      child.stdout.on('data', collect)
      child.stderr.on('data', collect)
      const cancelTimer = ctx.clock.setTimeout(() => { timedOut = true; killProcessGroup(child.pid) }, timeoutMs)
      const onAbort = (): void => { killProcessGroup(child.pid) }
      const finish = (outcome: ShellOutcome): void => {
        if (settled) return
        settled = true
        cancelTimer()
        ctx.signal.removeEventListener('abort', onAbort)
        resolve(outcome)
      }
      ctx.signal.addEventListener('abort', onAbort, { once: true })
      if (ctx.signal.aborted) onAbort()
      child.on('error', (err: NodeJS.ErrnoException) => {
        finish({ output, code: null, signal: null, truncated, timedOut, spawnError: err.code ?? err.message })
      })
      child.on('close', (code, signal) => {
        untrack()
        finish({ output, code, signal, truncated, timedOut, spawnError: null })
      })
    })
  }

  protected render(outcome: ProcessOutcome, timeoutMs: number): string {
    const notes: string[] = []
    if (outcome.timedOut) notes.push(`[超时 ${timeoutMs}ms,已杀掉]`)
    if (outcome.truncated) notes.push(`[输出截断于 ${PROCESS_TOOL_OUTPUT_LIMIT_BYTES} 字节]`)
    notes.push(outcome.spawnError !== null ? `[exit error ${outcome.spawnError}]` : `[exit ${outcome.code ?? `signal ${outcome.signal}`}]`)
    for (const line of outcome.blocked) notes.push(`[沙箱拦下:${line}]`)
    return `${outcome.output}${outcome.output.endsWith('\n') || outcome.output === '' ? '' : '\n'}${notes.join('\n')}`
  }
}

function killProcessGroup(leaderPid: number | undefined): void {
  if (leaderPid === undefined) return
  try {
    process.kill(-leaderPid, 'SIGKILL')
  } catch {
    return
  }
}
