import { t, type MessageKey } from '../i18n'
import type { ConnectorsBackend } from './mcp-connectors-backend'
import { connectorDraftToConfig, connectorDraftValidation, toConnectorRows } from './mcp-connectors-model'
import { mcpConnectorsPort } from './mcp-connectors-port'


function failed(error: string | undefined, fallback: MessageKey): never {
  throw new Error(error || t(fallback))
}

export const legacyConnectorsBackend: ConnectorsBackend = {
  list: async () => {
    const port = await mcpConnectorsPort()
    await port.ready()
    const response = await port.getServers()
    if (!response.success) throw new Error(response.error || t('connectors.loadFailed'))
    return toConnectorRows(response.servers ?? [])
  },

  setEnabled: async (row, enabled) => {
    const port = await mcpConnectorsPort()
    const response = await port.updateServer({ ...row.config, enabled })
    if (!response.success) failed(response.error, 'connectors.saveFailed')
  },

  reconnect: async (id) => {
    const port = await mcpConnectorsPort()
    const response = await port.connectServer(id)
    if (!response.success) failed(response.error, 'connectors.connectFailed')
  },

  remove: async (id) => {
    const port = await mcpConnectorsPort()
    const response = await port.removeServer(id)
    if (!response.success) failed(response.error, 'connectors.removeFailed')
  },

  save: async (draft, existing) => {
    const invalid = connectorDraftValidation(draft)
    if (invalid) throw new Error(t(invalid))
    const config = connectorDraftToConfig(draft, existing?.config)
    const port = await mcpConnectorsPort()
    const response = draft.id ? await port.updateServer(config) : await port.addServer(config)
    if (!response.success) failed(response.error, 'connectors.saveFailed')
  },

  logout: async (id) => {
    const port = await mcpConnectorsPort()
    const response = await port.logoutServer(id)
    if (!response.success) failed(response.error, 'connectors.saveFailed')
  },

  transports: ['stdio', 'http', 'sse'],
  knownServers: true,
}
