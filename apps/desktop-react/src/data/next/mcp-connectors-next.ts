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

/**
 * **设置页「连接器」的新后端那一套**(S4-c;接缝 `../mcp-connectors-backend.ts`,由 `mcp-connectors-source.ts` 经
 * `chooseBackend` 挑)。页面一个字不改,所以这里把新后端的两样东西摆成旧的那一形(`ConnectorRow`):
 *
 *  · **配置**是设置 `mcp` 一节的 `servers`(扩展 mcp 的那一节,`settings.get({id:'mcp'})`):每台 `{ id, name?, enabled,
 *    approval, transport: 'stdio' | 'http', … }`。写一律「现读 → 合一台 → 整列写回」(`settings-write.ts`),扩展自己按差集
 *    连 / 断 / 重连(只改 `approval` 不断开);
 *  · **状态与工具**是契约 `mcp` 的 `servers` 卡片(按设置里的顺序;`connected` / `connecting` / `disconnected` 带原因 /
 *    `disabled`)。断开带原因的那一台摆成 `error`(行底下一行原因 + 「重新连接」);新后端不自动重连,重连就是
 *    `mcp.reconnect` 一发;刚写进设置、卡片里还没有的那一台先算「连接中」;
 *  · **`approval`** 摆成行上那一格 `ask`(`ask` = 先问,`auto` = 不问就用)—— 这一套自述了 `setAsk`,行上才画那只开关;
 *  · **id**:新后端只许 `[a-z0-9_-]`,而且它会出现在模型看到的工具名里(`mcp__<id>__<工具>`),所以新建时从名字拼一个读得懂的
 *    (拼不出就叫 `connector`,撞了加 `-2`、`-3`),不用随机串;
 *  · **推送**:信号 `mcp.status`(一台连上、断开、工具清单变了)、`settings.changed` 里 `mcp` 那一节、流重新接上那一拍,
 *    都叫一次 `onChange`(调用方据此重拉)。
 *
 * 没有的:SSE 接法、OAuth 登录 / 登出、本机已知服务自动填好(新后端都不做,所以不交 `logout`、`transports` 里没有 `sse`、
 * `knownServers` 是 false)。环境变量在新后端的设置里是明文的,所以编辑时命令行与工作目录原样带出来;环境变量那一格
 * 照旧「留空 = 保持原样」,不把值摊到屏幕上。
 */

/** 这一侧用到的全局流的那两口(测试换一条假的)。 */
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

/** 设置 `mcp` 那一节的 id(扩展 mcp 的设置节)。 */
export const MCP_SETTINGS_SECTION = 'mcp'

/** 设置里的一台(新后端的形,只认这里用到的几格;别的格写回时原样带着)。 */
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

/** 设置值里那一列(形不对的条目跳过 —— 后端按 schema 校过,这里只是不让一格怪值把整页拖垮)。 */
export function serversOf(value: Readonly<Record<string, unknown>>): NextMcpServer[] {
  const list = value.servers
  if (!Array.isArray(list)) return []
  return list.filter((item): item is NextMcpServer => {
    if (typeof item !== 'object' || item === null) return false
    const one = item as { id?: unknown; transport?: unknown }
    return typeof one.id === 'string' && (one.transport === 'stdio' || one.transport === 'http')
  })
}

/** 一台 → 页面那一形里的 `config`(编辑与改开关时的底本)。 */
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

/** 设置里一台 + 它的卡片(可能还没有)→ 页面上一行。 */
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
    ...(server.transport === 'http' && server.url ? { url: server.url } : {}),
    ask: server.approval !== 'auto',
    config: configOf(server),
  }
}

/** 页面那一形的配置 + 先不先问 → 设置里的一台(`previous` 是设置里原来那一台:它多出来的格原样留着)。 */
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

/** 从名字拼一个新后端认的 id(`[a-z0-9_-]`),撞了就加 `-2`、`-3` …;拼不出来叫 `connector`。 */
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

  /** 现读那一列 → `change` → 整列写回(`change` 答 null = 不用写)。失败抛一句人话(后端原话)。 */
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
