import { TIMER_PROPOSE_TOOL } from '@onething/contract/timer'
import type { ToolResultData } from '@onething/contract/stages'
import { Tool, TOUCHES_NOTHING, type ExtensionApi, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import { requireDue } from './timer-automations.js'

interface ProposeArgs {
  readonly text: string
  readonly cron: string
}

export class TimerProposeTool extends Tool<ProposeArgs> {
  readonly id = TIMER_PROPOSE_TOOL
  readonly textFile = 'timer-tool-propose.md'
  readonly inputSchema = {
    type: 'object',
    properties: { text: { type: 'string' }, cron: { type: 'string' } },
    required: ['text', 'cron'],
  }

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): ProposeArgs {
    return { text: this.requireString(args, 'text').trim(), cron: this.requireString(args, 'cron').trim() }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(TOUCHES_NOTHING)
  }

  run(args: ProposeArgs, ctx: ToolContext): Promise<ToolResultData> {
    requireDue(args.cron, undefined, this.api.clock.now())
    return Promise.resolve({ text: ctx.text('result shown') })
  }
}
