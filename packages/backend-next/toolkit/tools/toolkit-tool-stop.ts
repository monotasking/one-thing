import type { ToolResultData } from '@onething/contract/stages'
import { TOUCHES_NOTHING, type ToolTouches } from '../toolkit-touches.js'
import { Tool, type ToolContext } from '../toolkit-tool.js'

const CALL_NAME = /^#?(\d+)$/

interface StopArgs {
  readonly number: number
}

export class StopTool extends Tool<StopArgs> {
  readonly id = 'stop'
  readonly textFile = 'toolkit/tools/toolkit-tool-stop.md'
  readonly inputSchema = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }

  parse(args: unknown): StopArgs {
    const id = this.requireString(args, 'id').trim()
    const match = CALL_NAME.exec(id)
    if (match === null) throw this.argsError(`id 要写成 #3 这样的号,收到 ${id}`)
    return { number: Number(match[1]) }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(TOUCHES_NOTHING)
  }

  override callLabel(args: StopArgs): string {
    return `stop #${args.number}`
  }

  async run(args: StopArgs, ctx: ToolContext): Promise<ToolResultData> {
    const outcome = await ctx.stopCall(args.number)
    return { text: ctx.text(`result ${outcome}`, { name: args.number }) }
  }
}

export const stopTool = new StopTool()
