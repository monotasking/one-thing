import type { ToolResultData } from '@onething/contract/stages'
import { TOUCHES_NOTHING, type ToolTouches } from '../toolkit-touches.js'
import { Tool, type ToolContext } from '../toolkit-tool.js'

const STOP_NAME = /^#?([^\s#]+)$/
const CALL_NUMBER = /^\d+$/

interface StopArgs {
  readonly name: string
}

export class StopTool extends Tool<StopArgs> {
  readonly id = 'stop'
  readonly textFile = 'toolkit/tools/toolkit-tool-stop.md'
  readonly inputSchema = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }

  parse(args: unknown): StopArgs {
    const id = this.requireString(args, 'id').trim()
    const name = STOP_NAME.exec(id)?.[1]
    if (name === undefined) throw this.argsError(`id 要写成 #3 这样的号或 #T3 这样的线程名字,收到 ${id}`)
    return { name }
  }

  override touches(args: StopArgs): Promise<ToolTouches> {
    return Promise.resolve(CALL_NUMBER.test(args.name) ? TOUCHES_NOTHING : { read: [], write: [`handle:${args.name}`] })
  }

  override callLabel(args: StopArgs): string {
    return `stop #${args.name}`
  }

  async run(args: StopArgs, ctx: ToolContext): Promise<ToolResultData> {
    if (!CALL_NUMBER.test(args.name)) return { text: await ctx.handles.stop(args.name) }
    const outcome = await ctx.stopCall(Number(args.name))
    return { text: ctx.text(`result ${outcome}`, { name: args.name }) }
  }
}

export const stopTool = new StopTool()
