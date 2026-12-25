import type { ContractClient } from '@onething/client-next/client-next-client'
import { mcpContract, type McpContract, type McpServerCard } from '@onething/contract/mcp'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import type { MCPServerConfig } from '@shared/mcp/types'
import { t } from '../../i18n'
import type { ConnectorsBackend } from '../mcp-connectors-backend'
import { connectorDraftToConfig, connectorDraftValidation, type ConnectorDraft, type ConnectorRow } from '../mcp-connectors-model'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { settingsChangedFor, updateSettingsSection } from './settings-write'


export type NextConnectorsFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextConnectorsDeps {
  readonly mcp: () => Promise<ContractClient<McpContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextConnectorsFeed
}

const DEFAULT_DEPS: NextConnectorsDeps = {
  mcp: () => nextApi(mcpContract),
  settings: () => nextApi(settingsContract),
  stream: nextStream,
}

export const MCP_SETTINGS_SECTION = 'mcp'

export interface NextMcpServer {
  readonly id: string
  readonly name?: string
  readonly enabled: boolean
  readonly approval: 'ask' | 'auto'
  readonly transport: 'stdio' | 'http'
  readonly command?: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly cwd?: string
  readonly url?: string
  readonly headers?: Readonly<Record<string, string>>
}

export function serversOf(value: Readonly<Record<string, unknown>>): NextMcpServer[] {
  const list = value.servers
  if (!Array.isArray(list)) return []
  return list.filter((item): item is NextMcpServer => {
    if (typeof item !== 'object' || item === null) return false
    const one = item as { id?: unknown; transport?: unknown }
    return typeof one.id === 'string' && (one.transport === 'stdio' || one.transport === 'http')
  })
}

export function configOf(server: NextMcpServer): MCPServerConfig {
  const base: MCPServerConfig = { id: server.id, name: server.name ?? server.id, transport: server.transport, enabled: server.enabled }
  if (server.transport === 'stdio') {
    return {
      ...base,
      ...(server.command ? { command: server.command } : {}),
      ...(server.args ? { args: [...server.args] } : {}),
      ...(server.env ? { env: { ...server.env } } : {}),
      ...(server.cwd ? { cwd: server.cwd } : {}),
    }
  }
  return { ...base, ...(server.url ? { url: server.url } : {}), ...(server.headers ? { headers: { ...server.headers } } : {}) }
}

const plainToolName = (name: string, serverId: string): string => {
  const prefix = `mcp__${serverId}__`
  return name.startsWith(prefix) ? name.slice(prefix.length) : name
}

export function connectorRowOf(server: NextMcpServer, card: McpServerCard | undefined): ConnectorRow {
  const status = !server.enabled
    ? 'disconnected'
    : card === undefined
      ? 'connecting'
      : card.status === 'connected'
        ? 'connected'
        : card.status === 'connecting'
          ? 'connecting'
          : card.error
            ? 'error'
            : 'disconnected'
  return {
    id: server.id,
    name: server.name ?? server.id,
    transport: server.transport,
    enabled: server.enabled,
    status,
    ...(server.enabled && card?.error ? { error: card.error } : {}),
    toolCount: card?.status === 'connected' ? card.tools.length : 0,
    tools: card?.status === 'connected' ? card.tools.map((name) => plainToolName(name, server.id)) : [],
    ...(server.transport === 'http' && server.url ? { url: server.url } : {}),
    ask: server.approval !== 'auto',
    config: configOf(server),
  }
}

export function serverOf(config: MCPServerConfig, approval: 'ask' | 'auto', previous: NextMcpServer | undefined): NextMcpServer {
  const base = { id: config.id, name: config.name, enabled: config.enabled, approval }
  if (config.transport === 'http') {
    return { ...base, transport: 'http', url: config.url ?? '', ...(config.headers ? { headers: config.headers } : previous?.headers ? { headers: previous.headers } : {}) }
  }
  return {
    ...base,
    transport: 'stdio',
    command: config.command ?? previous?.command ?? '',
    args: config.args ?? previous?.args ?? [],
    ...(config.env ? { env: config.env } : {}),
    ...(config.cwd ? { cwd: config.cwd } : {}),
  }
}

export function connectorIdFor(name: string, taken: readonly string[]): string {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  const base = slug || 'connector'
  if (!taken.includes(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`
    if (!taken.includes(candidate)) return candidate
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class NextConnectorsBackend implements ConnectorsBackend {
  readonly #deps: NextConnectorsDeps
  readonly transports = ['stdio', 'http'] as const
  readonly knownServers = false

  constructor(deps: NextConnectorsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async list(): Promise<ConnectorRow[]> {
    const [settings, mcp] = await Promise.all([this.#deps.settings(), this.#deps.mcp()])
    const [section, cards] = await Promise.all([settings.queries.get({ id: MCP_SETTINGS_SECTION }), mcp.queries.servers({})])
    const byId = new Map(cards.servers.map((card) => [card.id, card]))
    return serversOf(section.value)
      .map((server) => connectorRowOf(server, byId.get(server.id)))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }

  async setEnabled(row: ConnectorRow, enabled: boolean): Promise<void> {
    await this.#rewrite((servers) => {
      if (!servers.some((server) => server.id === row.id)) return null
      return servers.map((server) => (server.id === row.id ? { ...server, enabled } : server))
    })
  }

  readonly setAsk = async (row: ConnectorRow, ask: boolean): Promise<void> => {
    await this.#rewrite((servers) => {
      if (!servers.some((server) => server.id === row.id)) return null
      return servers.map((server) => (server.id === row.id ? { ...server, approval: ask ? 'ask' : 'auto' } : server))
    })
  }

  async reconnect(id: string): Promise<void> {
    try {
      await (await this.#deps.mcp()).commands.reconnect({ id })
    } catch (error) {
      throw new Error(messageOf(error) || t('connectors.connectFailed'))
    }
  }

  async remove(id: string): Promise<void> {
    await this.#rewrite((servers) => (servers.some((server) => server.id === id) ? servers.filter((server) => server.id !== id) : null), 'connectors.removeFailed')
  }

  async save(draft: ConnectorDraft, existing: ConnectorRow | undefined): Promise<void> {
    const invalid = connectorDraftValidation(draft)
    if (invalid) throw new Error(t(invalid))
    await this.#rewrite((servers) => {
      const previous = draft.id ? servers.find((server) => server.id === draft.id) : undefined
      const id = draft.id ?? connectorIdFor(draft.name, servers.map((server) => server.id))
      const config = connectorDraftToConfig({ ...draft, id }, existing?.config ?? (previous ? configOf(previous) : undefined))
      const next = serverOf(config, previous?.approval ?? 'ask', previous)
      return previous ? servers.map((server) => (server.id === previous.id ? next : server)) : [...servers, next]
    }, 'connectors.saveFailed')
  }

  readonly watch = (onChange: () => void): (() => void) => {
    const stream = this.#deps.stream()
    const offs = [
      stream.onSignal('mcp.status', () => onChange()),
      stream.onSignal('settings.changed', (payload) => {
        if (settingsChangedFor(payload, MCP_SETTINGS_SECTION)) onChange()
      }),
      stream.onReady(({ first }) => {
        if (!first) onChange()
      }),
    ]
    return () => {
      for (const off of offs) off()
    }
  }

  async #rewrite(change: (servers: readonly NextMcpServer[]) => readonly NextMcpServer[] | null, fallback: 'connectors.saveFailed' | 'connectors.removeFailed' = 'connectors.saveFailed'): Promise<void> {
    try {
      await updateSettingsSection(await this.#deps.settings(), MCP_SETTINGS_SECTION, (value) => {
        const next = change(serversOf(value))
        return next === null ? null : { servers: next }
      })
    } catch (error) {
      throw new Error(messageOf(error) || t(fallback))
    }
  }
}
