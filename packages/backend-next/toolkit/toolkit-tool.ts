import type { ToolResultData, ToolSpec } from '@onething/contract/stages'
import type { Logger } from '@onething/backend-next/logging'

export interface ToolContext {
  readonly sessionId: string
  readonly runId: string
  readonly workdir: string
  readonly signal: AbortSignal
  readonly log: Logger
}

export interface Tool<Args = unknown> {
  readonly id: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  readonly effects: readonly string[]
  validate(args: unknown): Args
  apply(args: Args, ctx: ToolContext): Promise<ToolResultData>
}

export class ToolArgsError extends Error {
  constructor(toolId: string, detail: string) {
    super(`工具 ${toolId} 的参数不对:${detail}`)
    this.name = 'ToolArgsError'
  }
}

export function toolSpec(tool: Tool): ToolSpec {
  return { name: tool.id, description: tool.description, inputSchema: tool.inputSchema }
}

export function requireString(toolId: string, args: unknown, field: string): string {
  const value = (args as Record<string, unknown> | null)?.[field]
  if (typeof value !== 'string' || value.length === 0) throw new ToolArgsError(toolId, `${field} 要是非空字符串`)
  return value
}
