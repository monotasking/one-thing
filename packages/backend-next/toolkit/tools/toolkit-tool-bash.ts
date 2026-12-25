import type { ToolResultData } from '@onething/contract/stages'
import { TOOL_WAIT_DEFAULT_SECONDS, Tool, clipped, type ToolContext, type ToolEnding } from '../toolkit-tool.js'
import { SCREEN_ROWS, SCREEN_SCROLLBACK_LINES } from './toolkit-tool-bash-screen.js'
import type { TerminalOutcome } from './toolkit-tool-bash-terminal.js'

export const BASH_TOOL_ID = 'bash'

export const BASH_MAX_WAIT_SECONDS = 600

export const BASH_LABEL_LIMIT = 200

export interface BashArgs {
  readonly command: string
  readonly wait: number
}

export class BashTool extends Tool<BashArgs> {
  readonly id = BASH_TOOL_ID
  readonly textFile = 'toolkit/tools/toolkit-tool-bash.md'
  readonly textValues = { defaultWait: TOOL_WAIT_DEFAULT_SECONDS, maxWait: BASH_MAX_WAIT_SECONDS }
  readonly inputSchema = { type: 'object', properties: { desc: { type: 'string' }, command: { type: 'string' }, wait: { type: 'number' } }, required: ['desc', 'command'] }

  parse(args: unknown): BashArgs {
    this.requireString(args, 'desc')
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

  override callLabel(args: BashArgs): string {
    return clipped(args.command, BASH_LABEL_LIMIT)
  }

  async run(args: BashArgs, ctx: ToolContext): Promise<ToolResultData> {
    const outcome = await ctx.sys.start(args.command)
    const full = [
      ...(outcome.screen.droppedEarlyLines ? [`[输出超过 ${SCREEN_ROWS + SCREEN_SCROLLBACK_LINES} 行,终端只留下最后这些行,更早的没有留下]`] : []),
      ...(outcome.screen.text === '' ? [] : [outcome.screen.text]),
      endingLine(outcome),
    ].join('\n')
    return { text: await ctx.clip(full) }
  }
}

export const bashTool = new BashTool()

function endingLine(outcome: TerminalOutcome): string {
  if (outcome.signal !== null) return `[exit signal ${outcome.signal}]`
  return `[exit ${outcome.exitCode}]`
}
