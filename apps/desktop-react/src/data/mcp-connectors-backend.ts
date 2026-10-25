import type { MCPTransportType } from '@shared/mcp/types'
import type { ConnectorDraft, ConnectorRow } from './mcp-connectors-model'

/**
 * **设置页「连接器」的数据层接缝**(S4-c;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)。
 *
 * 两套实现,挑哪一套只在 `mcp-connectors-source.ts` 的 `connectorsBackend()` 判;页面(`ConnectorsSettings.tsx`)
 * 与那几只 query / mutation 一个字不认识它们:
 *  · 旧后端 `mcp-connectors-backend-legacy.ts`:`mcp` RPC 域的七条方法(经 `mcp-connectors-port.ts`,测试照旧在那一层
 *    换假端口);
 *  · 新后端 `next/mcp-connectors-next.ts`:配置是设置 `mcp` 一节的 `servers`(一整列,写 = 现读 → 合一台 → 整列写回),
 *    状态与工具是契约 `mcp` 的 `servers`,重连是 `mcp.reconnect`,推送是信号 `mcp.status` 与 `settings.changed`。
 *
 * ── 可选的那几格是**能力自述**(与 `files-backend.ts` 同一个形)──────────────────
 * 一套实现做不到的事就不交那一格,页面问「这一格在不在」决定画不画 —— 组件里没有「新后端时怎样」的分支:
 *  · `logout`(忘掉一台的 OAuth 凭证):只有旧后端有;没有它就不画「登出」,删除确认里也不提「凭证会忘掉」;
 *  · `setAsk`(调用前先问我):只有新后端的设置里有这一格(`approval`);没有它行上不画那只开关;
 *  · `watch`(状态变了告诉我):只有新后端推 `mcp.status`;旧后端下照旧靠页面的「连接中就 2 秒补拉一次」。
 * 两格**数据**也是自述:`transports`(这一套认哪几种接法 —— 新后端没有 SSE)、`knownServers`(本机已知的服务会不会
 * 自动填进来 —— 只有旧后端这么做,页头那句说明据此二选一)。
 *
 * ── 失败怎么交 ────────────────────────────────────────────────────────────
 * 一律**抛** `Error`,`message` 是一句给人看的话(后端原话,没有原话时退回字典里那一句)。mutation 记进 `error`、
 * 回滚乐观补丁;页面把它画在那一行 / 那张对话框里。
 */
export interface ConnectorsBackend {
  /** 一列连接器,按名字排(名字相同按 id)。 */
  list(): Promise<ConnectorRow[]>
  /** 开 / 关一台。 */
  setEnabled(row: ConnectorRow, enabled: boolean): Promise<void>
  /** 断了重连一台。 */
  reconnect(id: string): Promise<void>
  /** 删一台。 */
  remove(id: string): Promise<void>
  /** 新建(`draft.id` 缺席)或保存一台。`existing` 是编辑时那一行此刻的样子。 */
  save(draft: ConnectorDraft, existing: ConnectorRow | undefined): Promise<void>
  /** 忘掉这一台的 OAuth 凭证。缺席 = 这一套没有登录这件事。 */
  readonly logout?: (id: string) => Promise<void>
  /** 调用前先不先问人。缺席 = 这一套没有这一格。 */
  readonly setAsk?: (row: ConnectorRow, ask: boolean) => Promise<void>
  /** 订「哪一台的状态或配置变了」;交回退订。缺席 = 这一套不推。 */
  readonly watch?: (onChange: () => void) => () => void
  /** 这一套认哪几种接法(对话框那只分段器的选项)。 */
  readonly transports: readonly MCPTransportType[]
  /** 装在这台电脑上的已知服务会不会自动出现在列表里(页头说明二选一)。 */
  readonly knownServers: boolean
}
