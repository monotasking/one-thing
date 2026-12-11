import { mcpRouter, type McpRoutes } from '@shared/ipc/mcp'
import type { MCPServerConfig } from '@shared/mcp/types'

export interface McpConnectorsPort {
  ready(): Promise<unknown>
  getServers(): Promise<McpRoutes['getServers']['output']>
  addServer(config: MCPServerConfig): Promise<McpRoutes['addServer']['output']>
  updateServer(config: MCPServerConfig): Promise<McpRoutes['updateServer']['output']>
  removeServer(serverId: string): Promise<McpRoutes['removeServer']['output']>
  connectServer(serverId: string): Promise<McpRoutes['connectServer']['output']>
  disconnectServer(serverId: string): Promise<McpRoutes['disconnectServer']['output']>
  logoutServer(serverId: string): Promise<McpRoutes['logoutServer']['output']>
}

let port: McpConnectorsPort | undefined

export function configureMcpConnectorsPort(next: McpConnectorsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<McpConnectorsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const api = client.api(mcpRouter)
  return {
    ready: () => whenConnected(),
    getServers: () => api.getServers({}),
    addServer: (config) => api.addServer({ config }),
    updateServer: (config) => api.updateServer({ config }),
    removeServer: (serverId) => api.removeServer({ serverId }),
    connectServer: (serverId) => api.connectServer({ serverId }),
    disconnectServer: (serverId) => api.disconnectServer({ serverId }),
    logoutServer: (serverId) => api.logoutServer({ serverId }),
  }
}

let pending: Promise<McpConnectorsPort> | undefined

export function mcpConnectorsPort(): Promise<McpConnectorsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
