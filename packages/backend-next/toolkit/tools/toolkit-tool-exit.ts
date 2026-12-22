import type { ToolResultData } from '@onething/contract/stages'
import { Tool, type ToolContext } from '../toolkit-tool.js'

interface ExitArgs {
  readonly ok: boolean
  readonly summary: string
}

export class ExitTool extends Tool<ExitArgs> {
  readonly id = 'exit'
  readonly textFile = 'toolkit/tools/toolkit-tool-exit.md'
  readonly inputSchema = { type: 'object', properties: { ok: { type: 'boolean' }, summary: { type: 'string' } }, required: ['ok', 'summary'] }
  readonly effects: readonly string[] = []

  parse(args: unknown): ExitArgs {
    const ok = (args as Record<string, unknown> | null)?.ok
    if (typeof ok !== 'boolean') throw this.argsError('ok 要是 true 或 false')
    return { ok, summary: this.requireString(args, 'summary') }
  }

  override touches(_args: ExitArgs, ctx: Pick<ToolContext, 'sessionId'>): Promise<readonly string[]> {
    return Promise.resolve([`session:${ctx.sessionId}`])
  }

  async run(args: ExitArgs, ctx: ToolContext): Promise<ToolResultData> {
    await ctx.exit(args.ok, args.summary)
    return { text: ctx.text(args.ok ? 'result ok' : 'result failed') }
  }
}

export const exitTool = new ExitTool()
