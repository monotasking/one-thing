import type { ExtensionSettingsApi } from '@onething/backend-next/extension'
import type { McpApproval, McpSettings } from './mcp-settings.js'

export class McpApprovals {
  private writes: Promise<void> = Promise.resolve()

  constructor(private readonly settings: ExtensionSettingsApi) {}

  of(serverId: string): McpApproval {
    return this.settings.get<McpSettings>().servers.find((server) => server.id === serverId)?.approval ?? 'ask'
  }

  setAuto(serverId: string): Promise<void> {
    const write = this.writes.then(() => this.writeAuto(serverId))
    this.writes = write.catch(() => undefined)
    return write
  }

  private async writeAuto(serverId: string): Promise<void> {
    const { servers } = this.settings.get<McpSettings>()
    if (!servers.some((server) => server.id === serverId)) throw new Error(`设置 mcp.servers 里已经没有 ${serverId},记不住「以后自动」`)
    await this.settings.patch({ servers: servers.map((server) => (server.id === serverId ? { ...server, approval: 'auto' } : server)) })
  }
}
