import { t, type MessageKey } from '../i18n'
import type { ConnectorsBackend } from './mcp-connectors-backend'
import { connectorDraftToConfig, connectorDraftValidation, toConnectorRows } from './mcp-connectors-model'
import { mcpConnectorsPort } from './mcp-connectors-port'

/**
 * **设置页「连接器」的旧后端那一套**(S4-c 从 `mcp-connectors-source.ts` 的取数与几只 mutation 里原样搬来;接缝在
 * `mcp-connectors-backend.ts`)。冻结:只修 bug。
 *
 * 全部打在 `mcp` RPC 域上(经 `mcp-connectors-port.ts`):增删改 / 连断 / 登出各一条,后端那一侧「写设置 + 改连接 +
 * 重建工具目录」一次做完,所以这里**不碰整份设置**。`success:false` 是「后端说不行」—— 抛出去,原话在 `message` 里。
 */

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

  /** 新建走 `addServer`(后端按 `enabled` 当场去连),编辑走 `updateServer`。 */
  save: async (draft, existing) => {
    const invalid = connectorDraftValidation(draft)
    if (invalid) throw new Error(t(invalid))
    const config = connectorDraftToConfig(draft, existing?.config)
    const port = await mcpConnectorsPort()
    const response = draft.id ? await port.updateServer(config) : await port.addServer(config)
    if (!response.success) failed(response.error, 'connectors.saveFailed')
  },

  /** 登出 = 忘掉这一台的 OAuth 凭证;下次连会重新要登录。 */
  logout: async (id) => {
    const port = await mcpConnectorsPort()
    const response = await port.logoutServer(id)
    if (!response.success) failed(response.error, 'connectors.saveFailed')
  },

  transports: ['stdio', 'http', 'sse'],
  knownServers: true,
}
