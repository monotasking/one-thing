import { chooseBackend } from './backends'
import { createMutation, createQuery } from './kernel'
import type { ConnectorsBackend } from './mcp-connectors-backend'
import { legacyConnectorsBackend } from './mcp-connectors-backend-legacy'
import type { ConnectorDraft, ConnectorRow } from './mcp-connectors-model'
import { NextConnectorsBackend } from './next/mcp-connectors-next'

export {
  connectorDraftToConfig,
  connectorDraftValidation,
  connectorsStillSettling,
  draftFromRow,
  emptyConnectorDraft,
  parseEnvText,
  splitCommandLine,
  toConnectorRows,
  type ConnectorDraft,
  type ConnectorRow,
  type ConnectorStatus,
} from './mcp-connectors-model'

/**
 * 设置页「连接器」那一页的取数与写路(2026-10-09,用户令「设置也增加 mcp(连接器)配置」;S4-c 起两套实现)。
 *
 * 屏幕形状与纯判据在 `mcp-connectors-model.ts`;**后端那一半**(打哪几条接口、写设置还是调方法)在接缝
 * `mcp-connectors-backend.ts` 后面,挑哪一套只在下面的 `connectorsBackend()`。这里只留与后端无关的那一半:
 * 一只 query、几只 mutation —— 写路成功后 `invalidate()` 对账(律①:就地更新,后台补拉,不清屏),乐观补丁先于忙态。
 */

/* ── 用哪一套实现 ──────────────────────────────────────────────────────── */

/**
 * 两个工厂都是模块级常量 —— `chooseBackend` 按工厂的身份记住造出来的那一份(新实现用到时才造)。新后端那一份自己
 * 不订任何东西(推送由下面的 `watching` 订、由它退),所以不用为 dispose 再记一份。
 */
const legacyConnectors = (): ConnectorsBackend => legacyConnectorsBackend
const nextConnectors = (): ConnectorsBackend => new NextConnectorsBackend()

/** 连接器那一侧用哪套实现(判据只在 `backends.ts`)。取数的那一刻才问:那时连通早就落定了。 */
export function connectorsBackend(): ConnectorsBackend {
  return chooseBackend({ legacy: legacyConnectors, next: nextConnectors })
}

/** 「状态变了」的订阅只订一份(第一次取数时装上;退订在 HMR dispose 与 reset 里)。 */
const watching: { off?: () => void } = {}

function ensureWatching(backend: ConnectorsBackend): void {
  if (watching.off || !backend.watch) return
  watching.off = backend.watch(() => connectorsQuery.invalidate())
}

/* ── 取数与写路 ────────────────────────────────────────────────────────── */

export const connectorsQuery = createQuery<ConnectorRow[]>('mcpConnectors', async () => {
  const backend = connectorsBackend()
  ensureWatching(backend)
  // 后端说不行就抛 —— kernel 记进 error 并留住上一份(律②)。
  return backend.list()
})

function rowOf(id: string): ConnectorRow | undefined {
  return connectorsQuery.get().data?.find((item) => item.id === id)
}

/** 开 / 关一行。乐观翻开关,后端按新配置连或断。 */
export const setConnectorEnabledMutation = createMutation<{ id: string; enabled: boolean }, void>(
  'mcpConnectors.setEnabled',
  {
    key: (input) => input.id,
    optimistic: (input) =>
      connectorsQuery.patch((prev) =>
        prev?.map((row) => (row.id === input.id ? { ...row, enabled: input.enabled } : row)),
      ),
    run: async (input) => {
      const row = rowOf(input.id)
      if (!row) return
      await connectorsBackend().setEnabled(row, input.enabled)
    },
    settle: () => connectorsQuery.invalidate(),
  },
)

/**
 * 调用前先不先问人(S4-c)。乐观翻,失败回滚。只有自述了 `setAsk` 的那一套会被调到(行上没有 `ask` 就不画开关)。
 */
export const setConnectorAskMutation = createMutation<{ id: string; ask: boolean }, void>('mcpConnectors.setAsk', {
  key: (input) => input.id,
  optimistic: (input) =>
    connectorsQuery.patch((prev) => prev?.map((row) => (row.id === input.id ? { ...row, ask: input.ask } : row))),
  run: async (input) => {
    const row = rowOf(input.id)
    const setAsk = connectorsBackend().setAsk
    if (!row || !setAsk) return
    await setAsk(row, input.ask)
  },
  settle: () => connectorsQuery.invalidate(),
})

export const reconnectConnectorMutation = createMutation<string, void>('mcpConnectors.reconnect', {
  key: (id) => id,
  optimistic: (id) =>
    connectorsQuery.patch((prev) =>
      prev?.map((row) => (row.id === id ? { ...row, status: 'connecting', error: undefined } : row)),
    ),
  run: (id) => connectorsBackend().reconnect(id),
  settle: () => connectorsQuery.invalidate(),
})

export const removeConnectorMutation = createMutation<string, void>('mcpConnectors.remove', {
  key: (id) => id,
  optimistic: (id) => connectorsQuery.patch((prev) => prev?.filter((row) => row.id !== id)),
  run: (id) => connectorsBackend().remove(id),
  settle: () => connectorsQuery.invalidate(),
})

/** 登出 = 忘掉这一台的 OAuth 凭证;下次连会重新要登录。只有自述了 `logout` 的那一套会被调到。 */
export const logoutConnectorMutation = createMutation<string, void>('mcpConnectors.logout', {
  key: (id) => id,
  run: async (id) => {
    await connectorsBackend().logout?.(id)
  },
  settle: () => connectorsQuery.invalidate(),
})

/** 新建或保存一行(新建与编辑走哪条接口由那一套实现自己定)。 */
export const saveConnectorMutation = createMutation<ConnectorDraft, void>('mcpConnectors.save', {
  key: (draft) => draft.id ?? 'new',
  run: (draft) => connectorsBackend().save(draft, draft.id ? rowOf(draft.id) : undefined),
  settle: () => connectorsQuery.invalidate(),
})

function stopWatching(): void {
  watching.off?.()
  watching.off = undefined
}

export function resetConnectorsSettings(): void {
  stopWatching()
  connectorsQuery.reset()
  setConnectorEnabledMutation.reset()
  setConnectorAskMutation.reset()
  reconnectConnectorMutation.reset()
  removeConnectorMutation.reset()
  logoutConnectorMutation.reset()
  saveConnectorMutation.reset()
}

/**
 * **HMR 退役**(壳 CLAUDE.md 施工纪律):订着的「状态变了」住在这个模块实例上,热更时退掉。复用
 * `resetConnectorsSettings()` 那一口拆卸,不写第二套。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetConnectorsSettings()
  })
}
