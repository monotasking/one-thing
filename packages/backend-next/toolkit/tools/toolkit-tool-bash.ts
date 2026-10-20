import type { ToolResultData } from '@onething/contract/stages'
import { ProcessTool } from '../toolkit-process-tool.js'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-runner.js'
import { clipped, type TableQuestion, type ToolContext } from '../toolkit-tool.js'

export const BASH_DEFAULT_TIMEOUT_MS = 30_000

export const OUTSIDE_SANDBOX_HINT = '[这条命令在沙箱里跑,上面是被拦下的操作;确实需要的话带 outsideSandbox: true 和 reason 重跑,会问用户一次]'

export interface BashArgs {
  readonly command: string
  readonly timeoutMs: number
  readonly outsideSandbox: boolean
  readonly reason: string | null
}

export class BashTool extends ProcessTool<BashArgs> {
  readonly id = 'bash'
  readonly description = '在工作目录里跑一条 bash 命令,返回 stdout 与 stderr。'
  readonly inputSchema = { type: 'object', properties: { command: { type: 'string' }, timeoutMs: { type: 'number' }, outsideSandbox: { type: 'boolean' }, reason: { type: 'string' } }, required: ['command'] }
  readonly effects = ['shell_exec']
  readonly usage = [
    '每次调用是一个新的 bash -c,在工作目录里跑:上一次的 cd 与变量不留,没有 stdin。',
    `缺省超时 ${BASH_DEFAULT_TIMEOUT_MS / 1000} 秒,长命令给大 timeoutMs;到点或被中止会杀掉命令和它起的全部子进程。`,
    'stdout 与 stderr 合在一起,末尾一行 [exit 码]。',
    `结果只给前 ${TOOL_RESULT_INLINE_LIMIT_BYTES / 1024}KB,截断时末尾一行写着原输出共多少字节;要全文就把输出重定向进文件,再用 read 分页读。`,
    '没有后台模式:命令起的进程没退、输出又没重定向,工具就一直等到超时,再连它一起杀掉;要留在后台跑写成 cmd > 文件 2>&1 &,命令正常结束时不会杀它。',
    '普通模式下命令在沙箱里跑(本机有没有沙箱看环境块 permissions 一行):只能写工作目录、$TMPDIR 与工具缓存,读不了 ~/.ssh 这类敏感目录,连不了 Unix 套接字(docker、ssh-agent);上网、连本机端口照常。',
    '被拦下的操作列在结果末尾 [沙箱拦下:…];确实需要就带 outsideSandbox: true 与 reason 重跑,会问用户一次。',
  ].join('\n')

  parse(args: unknown): BashArgs {
    const timeout = this.optionalNumber(args, 'timeoutMs')
    return {
      command: this.requireString(args, 'command'),
      timeoutMs: timeout !== undefined && timeout > 0 ? timeout : BASH_DEFAULT_TIMEOUT_MS,
      outsideSandbox: this.flag(args, 'outsideSandbox'),
      reason: this.optionalString(args, 'reason') ?? null,
    }
  }

  override insideTable(args: BashArgs, question: TableQuestion): Promise<boolean> {
    return Promise.resolve(question.sandboxAvailable && !args.outsideSandbox)
  }

  override askTitle(args: BashArgs, rawArgs: unknown): string {
    if (!args.outsideSandbox) return super.askTitle(args, rawArgs)
    return `${this.id} 出沙箱跑 ${clipped(args.command)}(理由:${args.reason ?? '没有写'})`
  }

  async run(args: BashArgs, ctx: ToolContext): Promise<ToolResultData> {
    const sandboxed = ctx.allowedBy === 'policy' && !ctx.yolo
    const outcome = await this.spawnShell(ctx, args.command, args.timeoutMs, sandboxed)
    const text = outcome.blocked.length === 0 ? this.render(outcome, args.timeoutMs) : `${this.render(outcome, args.timeoutMs)}\n${OUTSIDE_SANDBOX_HINT}`
    if (outcome.spawnError !== null) throw new Error(text)
    return { text }
  }
}

export const bashTool = new BashTool()
