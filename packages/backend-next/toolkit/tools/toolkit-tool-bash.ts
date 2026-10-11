import type { ToolResultData } from '@onething/contract/stages'
import { ProcessTool } from '../toolkit-process-tool.js'
import type { ToolContext } from '../toolkit-tool.js'

export const BASH_DEFAULT_TIMEOUT_MS = 30_000

export class BashTool extends ProcessTool<{ command: string; timeoutMs: number }> {
  readonly id = 'bash'
  readonly description = '在工作目录里跑一条 bash 命令,返回 stdout 与 stderr。'
  readonly inputSchema = { type: 'object', properties: { command: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['command'] }
  readonly effects = ['shell_exec']

  parse(args: unknown): { command: string; timeoutMs: number } {
    const timeout = this.optionalNumber(args, 'timeoutMs')
    return { command: this.requireString(args, 'command'), timeoutMs: timeout !== undefined && timeout > 0 ? timeout : BASH_DEFAULT_TIMEOUT_MS }
  }

  async run(args: { command: string; timeoutMs: number }, ctx: ToolContext): Promise<ToolResultData> {
    const outcome = await this.spawnShell(ctx, args.command, args.timeoutMs)
    return { text: this.render(outcome, args.timeoutMs) }
  }
}

export const bashTool = new BashTool()
