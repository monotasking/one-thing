import { ContractError } from '@onething/contract/contract-define'
import type { McpServerCard } from '@onething/contract/mcp'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { McpApprovals } from './mcp-approvals.js'
import { McpConnection } from './mcp-connection.js'
import { sameMcpConnection, type McpServerSettings } from './mcp-settings.js'
import type { McpTransportOpener } from './mcp-transport.js'

export class McpServers {
  private readonly connections = new Map<string, McpConnection>()
  private order: readonly string[] = []
  private closed = false
  private queue: Promise<void> = Promise.resolve()
  private readonly approvals: McpApprovals

  constructor(private readonly api: ExtensionApi, private readonly openTransport: McpTransportOpener) {
    this.approvals = new McpApprovals(api.settings)
  }

  apply(servers: readonly McpServerSettings[]): Promise<void> {
    return this.enqueue(() => this.applyNow(servers))
  }

  reconnect(id: string): Promise<McpServerCard> {
    return this.enqueue(async () => {
      const connection = this.connections.get(id)
      if (connection === undefined) throw new ContractError('MCP_SERVER_NOT_FOUND', `设置 mcp.servers 里没有 id 为 ${id} 的服务器`)
      if (connection.settings.enabled) {
        await connection.disconnect()
        await connection.connect()
      }
      return connection.card()
    })
  }

  async cards(): Promise<McpServerCard[]> {
    await this.queue
    return this.currentCards()
  }

  currentCards(): McpServerCard[] {
    return this.order.flatMap((id) => {
      const connection = this.connections.get(id)
      return connection === undefined ? [] : [connection.card()]
    })
  }

  async close(): Promise<void> {
    this.closed = true
    const all = [...this.connections.values()]
    this.connections.clear()
    this.order = []
    await Promise.all(all.map((connection) => connection.disconnect()))
  }

  private async applyNow(servers: readonly McpServerSettings[]): Promise<void> {
    if (this.closed) return
    const wanted = new Map(servers.map((server) => [server.id, server]))
    const leaving = [...this.connections.values()].filter((connection) => {
      const next = wanted.get(connection.id)
      return next === undefined || !sameMcpConnection(connection.settings, next)
    })
    for (const connection of leaving) this.connections.delete(connection.id)
    await Promise.all(leaving.map((connection) => connection.disconnect()))
    if (this.closed) return
    for (const server of servers) {
      if (this.connections.has(server.id)) continue
      const connection = new McpConnection(server, this.api, this.openTransport, this.approvals)
      this.connections.set(server.id, connection)
      if (server.enabled) void connection.connect()
      else connection.announce()
    }
    this.order = servers.map((server) => server.id)
    this.api.environment.invalidate()
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }
}
