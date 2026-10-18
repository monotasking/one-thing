import type { ToolResultData } from '@onething/contract/stages'
import { Tool, type ToolContext } from '@onething/backend-next/extension'

export const MCP_CALL_EFFECT = 'mcp_call'

export const MCP_TOOL_ID_MAX_CHARS = 64

export interface McpToolCaller {
  call(remoteName: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResultData>
}

export interface McpToolDefinition {
  readonly id: string
  readonly remoteName: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
}

export class McpTool extends Tool<Record<string, unknown>> {
  readonly tier = 'on-demand'
  readonly effects: readonly string[] = [MCP_CALL_EFFECT]
  readonly id: string
  readonly remoteName: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>

  constructor(definition: McpToolDefinition, private readonly server: McpToolCaller) {
    super()
    this.id = definition.id
    this.remoteName = definition.remoteName
    this.description = definition.description
    this.inputSchema = definition.inputSchema
  }

  parse(args: unknown): Record<string, unknown> {
    if (args === undefined || args === null) return {}
    if (typeof args !== 'object' || Array.isArray(args)) throw this.argsError('参数要是一个 JSON 对象')
    return args as Record<string, unknown>
  }

  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResultData> {
    return this.server.call(this.remoteName, args, ctx)
  }
}

export function allocateMcpToolIds(serverId: string, remoteNames: readonly string[], previous: ReadonlyMap<string, string>): Map<string, string> {
  const chosen = new Map<string, string>()
  const used = new Set<string>()
  for (const name of remoteNames) {
    const kept = previous.get(name)
    if (kept === undefined || chosen.has(name)) continue
    chosen.set(name, kept)
    used.add(kept)
  }
  for (const name of remoteNames) {
    if (chosen.has(name)) continue
    const id = freeId(`mcp__${serverId}__${name.replace(/[^A-Za-z0-9_-]/g, '_')}`, used)
    chosen.set(name, id)
    used.add(id)
  }
  return new Map(remoteNames.map((name) => [name, chosen.get(name) ?? '']))
}

function freeId(base: string, used: ReadonlySet<string>): string {
  const plain = base.slice(0, MCP_TOOL_ID_MAX_CHARS)
  if (!used.has(plain)) return plain
  for (let n = 2; ; n++) {
    const suffix = `_${n}`
    const candidate = `${base.slice(0, MCP_TOOL_ID_MAX_CHARS - suffix.length)}${suffix}`
    if (!used.has(candidate)) return candidate
  }
}
