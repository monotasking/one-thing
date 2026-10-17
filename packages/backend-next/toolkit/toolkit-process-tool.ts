import { spawn } from 'node:child_process'
import { Tool, type ToolContext } from './toolkit-tool.js'

export const PROCESS_TOOL_OUTPUT_LIMIT_BYTES = 200 * 1024

export interface ProcessOutcome {
  readonly output: string
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  readonly truncated: boolean
  readonly timedOut: boolean
}

export abstract class ProcessTool<Args> extends Tool<Args> {
  protected spawnShell(ctx: ToolContext, command: string, timeoutMs: number): Promise<ProcessOutcome> {
    return new Promise((resolve) => {
      const child = spawn('bash', ['-c', command], { cwd: ctx.workdir, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
      let output = ''
      let truncated = false
      let timedOut = false
      const collect = (chunk: Buffer): void => {
        if (output.length >= PROCESS_TOOL_OUTPUT_LIMIT_BYTES) { truncated = true; return }
        output += chunk.toString('utf8')
      }
      child.stdout.on('data', collect)
      child.stderr.on('data', collect)
      const cancelTimer = ctx.clock.setTimeout(() => { timedOut = true; killProcessGroup(child.pid) }, timeoutMs)
      const onAbort = (): void => { killProcessGroup(child.pid) }
      ctx.signal.addEventListener('abort', onAbort, { once: true })
      if (ctx.signal.aborted) onAbort()
      child.on('close', (code, signal) => {
        cancelTimer()
        ctx.signal.removeEventListener('abort', onAbort)
        resolve({ output, code, signal, truncated, timedOut })
      })
    })
  }

  protected render(outcome: ProcessOutcome, timeoutMs: number): string {
    const notes: string[] = []
    if (outcome.timedOut) notes.push(`[超时 ${timeoutMs}ms,已杀掉]`)
    if (outcome.truncated) notes.push(`[输出截断于 ${PROCESS_TOOL_OUTPUT_LIMIT_BYTES} 字节]`)
    notes.push(`[exit ${outcome.code ?? `signal ${outcome.signal}`}]`)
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
