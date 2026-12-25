import { ContractError } from '@onething/contract/contract-define'
import type { McpServerCard } from '@onething/contract/mcp'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { McpCall } from './mcp-call.js'
import { McpApprovals } from './mcp-approvals.js'
import { McpConnection } from './mcp-connection.js'
import { McpManuals } from './mcp-manual.js'
import { sameMcpConnection, type McpServerSettings } from './mcp-settings.js'
import type { McpTransportOpener } from './mcp-transport.js'

export const MCP_SET_PREFIX = 'mcp:'

export class McpServers {
  private readonly connections = new Map<string, McpConnection>()
  private readonly names = new Map<string, () => void>()
  private withdrawCommand: (() => void) | null = null
  private order: readonly string[] = []
  private closed = false
  private queue: Promise<void> = Promise.resolve()
  private readonly approvals: McpApprovals
  private readonly command: McpCall
  private readonly manuals: McpManuals

  constructor(private readonly api: ExtensionApi, private readonly openTransport: McpTransportOpener) {
    this.approvals = new McpApprovals(api.settings)
    this.manuals = new McpManuals(api.storage, api.texts)
    this.command = new McpCall({ visibleTo: async (sessionId) => this.visible((await api.sessions.task(sessionId)).settings.toolNames) }, this.manuals, api.texts, api.log)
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
    return this.listed().map((connection) => connection.card())
  }

  visible(toolNames: readonly string[]): readonly McpConnection[] {
    const wanted = toolNames.filter((name) => name.startsWith(MCP_SET_PREFIX))
    return wanted.length === 0 ? this.listed() : this.listed().filter(({ id }) => wanted.includes(`${MCP_SET_PREFIX}${id}`))
  }

  private listed(): readonly McpConnection[] {
    return this.order.flatMap((id) => this.connections.get(id) ?? [])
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
    await this.manuals.keepOnly(servers.map(({ id }) => id))
    if (this.closed) return
    for (const server of servers) {
      if (this.connections.has(server.id)) continue
      const connection = new McpConnection(server, this.api, this.openTransport, this.approvals, this.manuals)
      this.connections.set(server.id, connection)
      if (server.enabled) void connection.connect()
      else connection.announce()
    }
    this.order = servers.map((server) => server.id)
    this.announceNames()
    this.api.sessions.invalidate()
  }

  private announceNames(): void {
    for (const [id, withdraw] of [...this.names]) {
      if (this.order.includes(id)) continue
      withdraw()
      this.names.delete(id)
    }
    for (const id of this.order) {
      if (!this.names.has(id)) this.names.set(id, this.api.tools.registerSet({ id: `${MCP_SET_PREFIX}${id}`, members: [] }))
    }
    if (this.order.length > 0) this.withdrawCommand ??= this.api.commands.register(this.command)
    else {
      this.withdrawCommand?.()
      this.withdrawCommand = null
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }
}
