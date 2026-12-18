import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import { canonicalPath } from '@onething/backend-next/permission'
import { ProcessTool } from '../toolkit-process-tool.js'
import { NO_WORKDIR_REFUSAL, TOOL_WAIT_DEFAULT_SECONDS, clipped, type AlwaysOption, type TableQuestion, type ToolContext, type ToolEnding } from '../toolkit-tool.js'
import { classifyShell, type CommandVerdict } from './toolkit-tool-bash-classify.js'
import { bashParser } from './toolkit-tool-bash-grammar.js'
import { parseShell } from './toolkit-tool-bash-parse.js'
import { SCREEN_ROWS, SCREEN_SCROLLBACK_LINES } from './toolkit-tool-bash-screen.js'
import { runInTerminal, type TerminalOutcome } from './toolkit-tool-bash-terminal.js'

export const BASH_MAX_WAIT_SECONDS = 600

export const BASH_ASK_TITLE_LIMIT = 200

export interface BashArgs {
  readonly command: string
  readonly wait: number
}

export function commandRulesLabel(classes: readonly string[]): string {
  return `${classes.map((name) => `\`${name}\``).join('、')} ${classes.length === 1 ? '这类' : '这几类'}以后不问(本项目)`
}

export class BashTool extends ProcessTool<BashArgs> {
  readonly id = 'bash'
  readonly textFile = 'toolkit/tools/toolkit-tool-bash.md'
  readonly textValues = { defaultWait: TOOL_WAIT_DEFAULT_SECONDS, maxWait: BASH_MAX_WAIT_SECONDS }
  readonly inputSchema = { type: 'object', properties: { command: { type: 'string' }, wait: { type: 'number' } }, required: ['command'] }
  readonly effects = ['shell_exec']

  parse(args: unknown): BashArgs {
    const wait = this.optionalNumber(args, 'wait')
    return {
      command: this.requireString(args, 'command'),
      wait: wait === undefined || wait < 0 ? TOOL_WAIT_DEFAULT_SECONDS : Math.min(wait, BASH_MAX_WAIT_SECONDS),
    }
  }

  override waitSeconds(args: BashArgs): number {
    return args.wait
  }

  override ending(result: ToolResultData, ok: boolean): ToolEnding {
    const text = 'text' in result && typeof result.text === 'string' ? result.text : ''
    const last = text.trimEnd().split('\n').at(-1) ?? ''
    const code = /^\[exit (\d+)\]$/.exec(last)
    if (code !== null) return { code: Number(code[1]), summary: `exit ${code[1]}` }
    const signal = /^\[exit signal (\S+)\]$/.exec(last)
    return signal !== null ? { code: null, summary: `signal ${signal[1]}` } : super.ending(result, ok)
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
    const outcome = await runInTerminal(ctx, args.command)
    const full = [
      ...(outcome.screen.droppedEarlyLines ? [`[输出超过 ${SCREEN_ROWS + SCREEN_SCROLLBACK_LINES} 行,终端只留下最后这些行,更早的没有留下]`] : []),
      ...(outcome.screen.text === '' ? [] : [outcome.screen.text]),
      endingLine(outcome),
    ].join('\n')
    return { text: await ctx.clip(full) }
  }

  private async verdict(args: BashArgs, question: TableQuestion): Promise<CommandVerdict> {
    if (question.workdir === null) throw new Error(NO_WORKDIR_REFUSAL)
    const parsed = parseShell(await bashParser(), args.command)
    return classifyShell(parsed, { workdir: await canonicalPath(path.resolve(question.workdir)), table: question.table, allowed: question.commandRules.allowed, realPath: canonicalPath })
  }
}

export const bashTool = new BashTool()

function endingLine(outcome: TerminalOutcome): string {
  if (outcome.signal !== null) return `[exit signal ${outcome.signal}]`
  return `[exit ${outcome.exitCode}]`
}
