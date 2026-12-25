import type { McpServerCard } from '@onething/contract/mcp'

export const MCP_ENVIRONMENT_ACTION_LIMIT = 30

export function mcpServerEntry(card: McpServerCard, manualFile: string | null): string {
  const title = card.name === card.id ? card.id : `${card.id} (${card.name})`
  if (card.status === 'disabled') return `${title}: disabled`
  if (card.status === 'connecting') return `${title}: connecting`
  if (card.status === 'disconnected') return `${title}: disconnected (${card.error ?? 'unknown reason'})`
  if (card.tools.length === 0) return `${title}: connected, no actions`
  return [
    '<skill>',
    `  <name>${escapeXml(card.id)}</name>`,
    `  <description>${escapeXml(`${card.name}: ${actionList(card.tools)}`)}</description>`,
    ...(manualFile === null ? [] : [`  <location>${escapeXml(manualFile)}</location>`]),
    `  <command>mcp-call ${escapeXml(card.id)}</command>`,
    '</skill>',
  ].join('\n')
}

function actionList(names: readonly string[]): string {
  const rest = names.length > MCP_ENVIRONMENT_ACTION_LIMIT ? ` and ${names.length - MCP_ENVIRONMENT_ACTION_LIMIT} more` : ''
  return `${names.length === 1 ? '1 action' : `${names.length} actions`}: ${names.slice(0, MCP_ENVIRONMENT_ACTION_LIMIT).join(', ')}${rest}`
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
