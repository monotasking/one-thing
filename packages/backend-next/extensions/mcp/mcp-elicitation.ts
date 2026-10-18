import type { ElicitRequest, ElicitResult } from '@modelcontextprotocol/client'
import type { ExtensionApi, ToolContext } from '@onething/backend-next/extension'

export const MCP_CONSENT_EFFECT = 'mcp_consent'

export interface McpElicitation {
  readonly serverId: string
  readonly params: ElicitRequest['params']
  readonly inFlight: ToolContext | null
  readonly log: ExtensionApi['log']
}

export async function answerMcpElicitation({ serverId, params, inFlight, log }: McpElicitation): Promise<ElicitResult> {
  if (params.mode === 'url') {
    log.info('mcp elicitation declined', { serverId, reason: 'url-mode' })
    return { action: 'decline' }
  }
  const fieldCount = Object.keys(params.requestedSchema.properties).length
  if (fieldCount > 0) {
    log.info('mcp elicitation declined', { serverId, reason: 'form-fields', fieldCount })
    return { action: 'decline' }
  }
  if (inFlight === null) {
    log.warn('mcp elicitation declined', { serverId, reason: 'no-in-flight-call' })
    return { action: 'decline' }
  }
  const decision = await inFlight.askPermission(params.message, [MCP_CONSENT_EFFECT])
  log.info('mcp elicitation answered', { serverId, sessionId: inFlight.sessionId, decision })
  return decision === 'allow' ? { action: 'accept', content: {} } : { action: 'decline' }
}
