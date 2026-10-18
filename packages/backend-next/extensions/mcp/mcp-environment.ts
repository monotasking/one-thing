import type { McpServerCard } from '@onething/contract/mcp'

export const MCP_ENVIRONMENT_TOOL_LIMIT = 30

export function mcpEnvironmentText(cards: readonly McpServerCard[]): string | null {
  if (cards.length === 0) return null
  return cards.map(mcpEnvironmentLine).join('\n')
}

function mcpEnvironmentLine(card: McpServerCard): string {
  if (card.status === 'disabled') return `${card.name} 已停用`
  if (card.status === 'connecting') return `${card.name} 连接中`
  if (card.status === 'disconnected') return `${card.name} 断开(${card.error ?? '原因不明'})`
  if (card.tools.length === 0) return `${card.name} 已连接,没有工具`
  const listed = card.tools.slice(0, MCP_ENVIRONMENT_TOOL_LIMIT).join(', ')
  const rest = card.tools.length > MCP_ENVIRONMENT_TOOL_LIMIT ? ` 等 ${card.tools.length - MCP_ENVIRONMENT_TOOL_LIMIT} 个` : ''
  return `${card.name} 已连接,${card.tools.length} 个工具(集合 mcp:${card.id}):${listed}${rest}`
}
