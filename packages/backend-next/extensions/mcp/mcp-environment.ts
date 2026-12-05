import type { McpServerCard } from '@onething/contract/mcp'

export const MCP_ENVIRONMENT_TOOL_LIMIT = 30

export function mcpEnvironmentText(cards: readonly McpServerCard[]): string | null {
  if (cards.length === 0) return null
  return cards.map(mcpEnvironmentLine).join('\n')
}

function mcpEnvironmentLine(card: McpServerCard): string {
  if (card.status === 'disabled') return `${card.name}: disabled`
  if (card.status === 'connecting') return `${card.name}: connecting`
  if (card.status === 'disconnected') return `${card.name}: disconnected (${card.error ?? 'unknown reason'})`
  if (card.tools.length === 0) return `${card.name}: connected, no tools`
  const listed = card.tools.slice(0, MCP_ENVIRONMENT_TOOL_LIMIT).join(', ')
  const rest = card.tools.length > MCP_ENVIRONMENT_TOOL_LIMIT ? ` and ${card.tools.length - MCP_ENVIRONMENT_TOOL_LIMIT} more` : ''
  const count = card.tools.length === 1 ? '1 tool' : `${card.tools.length} tools`
  return `${card.name}: connected, ${count} (set mcp:${card.id}): ${listed}${rest}`
}
