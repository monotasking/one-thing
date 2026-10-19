import type { ToolResultData } from '@onething/contract/stages'
import type { Toolkit } from '../toolkit-runner.js'
import { Tool, type ToolContext } from '../toolkit-tool.js'

export const LOAD_TOOL_ID = 'tools_load'

export class LoadTool extends Tool<{ names: readonly string[] }> {
  readonly id = LOAD_TOOL_ID
  readonly description = [
    '把按需工具的完整定义加进工具面。环境里列着的按需工具只有名字与一句话,要用其中的工具先调这只工具加载它。',
    'names 写工具 id 或工具集合名,可以一次写几个;集合展开成它里面的全部按需工具。',
    '加载从下一次请求起生效,之后整个会话一直在,不用再加载。常驻工具本来就在面上,不用加载。',
  ].join('\n')
  readonly inputSchema = { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, minItems: 1 } }, required: ['names'] }
  readonly effects: readonly string[] = []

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

  async run(args: { names: readonly string[] }, ctx: ToolContext): Promise<ToolResultData> {
    await ctx.loadTools(args.names)
    return { text: `已加载:${args.names.join(', ')};下一次请求起可用` }
  }
}
