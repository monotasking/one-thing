import type { ToolResultData } from '@onething/contract/stages'
import { ProcessTool } from '../toolkit-process-tool.js'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-runner.js'
import type { ToolContext } from '../toolkit-tool.js'

export const BASH_DEFAULT_TIMEOUT_MS = 30_000

export class BashTool extends ProcessTool<{ command: string; timeoutMs: number }> {
  readonly id = 'bash'
  readonly description = '在工作目录里跑一条 bash 命令,返回 stdout 与 stderr。'
  readonly inputSchema = { type: 'object', properties: { command: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['command'] }
  readonly effects = ['shell_exec']
  readonly usage = [
    '每次调用是一个新的 bash -c,在工作目录里跑:上一次的 cd 与变量不留,没有 stdin。',
    `缺省超时 ${BASH_DEFAULT_TIMEOUT_MS / 1000} 秒,长命令给大 timeoutMs;到点或被中止会杀掉命令和它起的全部子进程。`,
    'stdout 与 stderr 合在一起,末尾一行 [exit 码]。',
    `结果只给前 ${TOOL_RESULT_INLINE_LIMIT_BYTES / 1024}KB,截断时末尾一行写着原输出共多少字节;要全文就把输出重定向进文件,再用 read 分页读。`,
    '没有后台模式:命令起的进程没退、输出又没重定向,工具就一直等到超时,再连它一起杀掉;要留在后台跑写成 cmd > 文件 2>&1 &,命令正常结束时不会杀它。',
  ].join('\n')

  parse(args: unknown): { command: string; timeoutMs: number } {
    const timeout = this.optionalNumber(args, 'timeoutMs')
    return { command: this.requireString(args, 'command'), timeoutMs: timeout !== undefined && timeout > 0 ? timeout : BASH_DEFAULT_TIMEOUT_MS }
  }

  async run(args: { command: string; timeoutMs: number }, ctx: ToolContext): Promise<ToolResultData> {
    const outcome = await this.spawnShell(ctx, args.command, args.timeoutMs)
    if (outcome.spawnError !== null) throw new Error(this.render(outcome, args.timeoutMs))
    return { text: this.render(outcome, args.timeoutMs) }
  }
}

export const bashTool = new BashTool()
