import type { ToolResultData } from '@onething/contract/stages'
import type { Toolkit } from '../toolkit-runner.js'
import { READS_ANYTHING, type ToolTouches } from '../toolkit-touches.js'
import { Tool, type ToolContext } from '../toolkit-tool.js'

export const LOAD_TOOL_ID = 'tools_load'
export const LOAD_TOOL_TEXT_FILE = 'toolkit/tools/toolkit-tool-load.md'

export class LoadTool extends Tool<{ names: readonly string[] }> {
  readonly id = LOAD_TOOL_ID
  readonly textFile = LOAD_TOOL_TEXT_FILE
  readonly inputSchema = { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, minItems: 1 } }, required: ['names'] }

  constructor(private readonly toolkit: Pick<Toolkit, 'tierOf'>) {
    super()
  }

  parse(args: unknown): { names: readonly string[] } {
    const names = (args as Record<string, unknown> | null)?.names
    if (!Array.isArray(names) || names.length === 0 || names.some((name) => typeof name !== 'string' || name.length === 0)) throw this.argsError('names 要是非空字符串组成的非空数组')
    const unique = [...new Set(names as string[])]
    const problems = unique.flatMap((name) => {
      const tier = this.toolkit.tierOf(name)
      if (tier === null) return [`没有叫 ${name} 的工具或工具集合`]
      if (tier === 'resident') return [`${name} 已在面上`]
      return []
    })
    if (problems.length > 0) throw this.argsError(`${problems.join(';')};什么都没加载`)
    return { names: unique }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(READS_ANYTHING)
  }

  async run(args: { names: readonly string[] }, ctx: ToolContext): Promise<ToolResultData> {
    await ctx.loadTools(args.names)
    return { text: `已加载:${args.names.join(', ')};下一次请求起可用` }
  }
}
