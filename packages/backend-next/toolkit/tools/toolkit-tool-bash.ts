import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import { canonicalPath } from '@onething/backend-next/permission'
import { ProcessTool } from '../toolkit-process-tool.js'
import { NO_WORKDIR_REFUSAL, clipped, type AlwaysOption, type TableQuestion, type ToolContext } from '../toolkit-tool.js'
import { classifyShell, type CommandVerdict } from './toolkit-tool-bash-classify.js'
import { startInBackground } from './toolkit-tool-bash-background.js'
import { bashParser } from './toolkit-tool-bash-grammar.js'
import { saveFullOutput, textForModel } from './toolkit-tool-bash-output.js'
import { parseShell } from './toolkit-tool-bash-parse.js'
import { SCREEN_ROWS, SCREEN_SCROLLBACK_LINES } from './toolkit-tool-bash-screen.js'
import { runInTerminal, type TerminalOutcome } from './toolkit-tool-bash-terminal.js'

export const BASH_DEFAULT_TIMEOUT_SECONDS = 120

export const BASH_MAX_TIMEOUT_SECONDS = 600

export const BASH_ASK_TITLE_LIMIT = 200

export interface BashArgs {
  readonly command: string
  readonly timeout: number
  readonly background: boolean
}

export function commandRulesLabel(classes: readonly string[]): string {
  return `${classes.map((name) => `\`${name}\``).join('、')} ${classes.length === 1 ? '这类' : '这几类'}以后不问(本项目)`
}

export class BashTool extends ProcessTool<BashArgs> {
  readonly id = 'bash'
  readonly description = '在工作目录里跑一条 bash 命令。'
  readonly inputSchema = { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' }, background: { type: 'boolean' } }, required: ['command'] }
  readonly effects = ['shell_exec']
  readonly usage = [
    '- 每次都是新的 bash,从工作目录起跑,没有输入;调用之间 cd 和变量不保留。',
    '- 输出太长时只给头尾,完整输出存成文件,结果里给路径。',
    `- 超时缺省 ${BASH_DEFAULT_TIMEOUT_SECONDS} 秒,可传 timeout(秒,最多 ${BASH_MAX_TIMEOUT_SECONDS})。`,
    '- 不会自己结束的命令传 background: true,马上返回编号、进程号和输出文件;命令结束时它起的其他进程会被清掉。',
  ].join('\n')

  parse(args: unknown): BashArgs {
    const timeout = this.optionalNumber(args, 'timeout')
    return {
      command: this.requireString(args, 'command'),
      timeout: timeout === undefined || timeout <= 0 ? BASH_DEFAULT_TIMEOUT_SECONDS : Math.min(timeout, BASH_MAX_TIMEOUT_SECONDS),
      background: this.flag(args, 'background'),
    }
  }

  override async insideTable(args: BashArgs, question: TableQuestion): Promise<boolean> {
    return (await this.verdict(args, question)).kind === 'allowed'
  }

  override async alwaysOption(args: BashArgs, question: TableQuestion): Promise<AlwaysOption | null> {
    const verdict = await this.verdict(args, question)
    if (verdict.kind !== 'ask' || verdict.remember === null) return null
    const classes = verdict.remember
    return { label: commandRulesLabel(classes), remember: () => question.commandRules.remember(classes) }
  }

  override askTitle(args: BashArgs): string {
    return clipped(args.command, BASH_ASK_TITLE_LIMIT)
  }

  async run(args: BashArgs, ctx: ToolContext): Promise<ToolResultData> {
    if (args.background) {
      const started = await startInBackground(ctx, args.command)
      return { text: `后台命令 #${started.number} 已起:进程号 ${started.pid},输出写在 ${started.outputFile};看输出用 read 或 tail -n 50 读这个文件,停用 kill ${started.pid}` }
    }
    const outcome = await runInTerminal(ctx, args.command, args.timeout * 1000)
    const full = [
      ...(outcome.screen.droppedEarlyLines ? [`[输出超过 ${SCREEN_ROWS + SCREEN_SCROLLBACK_LINES} 行,终端只留下最后这些行,更早的没有留下]`] : []),
      ...(outcome.screen.text === '' ? [] : [outcome.screen.text]),
      endingLine(outcome, args.timeout),
    ].join('\n')
    return { text: textForModel(full, await saveFullOutput(ctx.scratchDir, ctx.callId, full)) }
  }

  private async verdict(args: BashArgs, question: TableQuestion): Promise<CommandVerdict> {
    if (question.workdir === null) throw new Error(NO_WORKDIR_REFUSAL)
    const parsed = parseShell(await bashParser(), args.command)
    return classifyShell(parsed, { workdir: await canonicalPath(path.resolve(question.workdir)), table: question.table, allowed: question.commandRules.allowed, realPath: canonicalPath })
  }
}

export const bashTool = new BashTool()

function endingLine(outcome: TerminalOutcome, timeoutSeconds: number): string {
  if (outcome.timedOut) return `[超时 ${timeoutSeconds} 秒,已杀掉]`
  if (outcome.signal !== null) return `[exit signal ${outcome.signal}]`
  return `[exit ${outcome.exitCode}]`
}
