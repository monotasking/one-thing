import type { MCPTransportType } from '@shared/mcp/types'
import type { ConnectorDraft, ConnectorRow } from './mcp-connectors-model'

export interface ConnectorsBackend {
  list(): Promise<ConnectorRow[]>
  setEnabled(row: ConnectorRow, enabled: boolean): Promise<void>
  reconnect(id: string): Promise<void>
  remove(id: string): Promise<void>
  save(draft: ConnectorDraft, existing: ConnectorRow | undefined): Promise<void>
  readonly logout?: (id: string) => Promise<void>
  readonly setAsk?: (row: ConnectorRow, ask: boolean) => Promise<void>
  readonly watch?: (onChange: () => void) => () => void
  readonly transports: readonly MCPTransportType[]
  readonly knownServers: boolean
}
