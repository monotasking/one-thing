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



const legacyConnectors = (): ConnectorsBackend => legacyConnectorsBackend
const nextConnectors = (): ConnectorsBackend => new NextConnectorsBackend()

export function connectorsBackend(): ConnectorsBackend {
  return chooseBackend({ legacy: legacyConnectors, next: nextConnectors })
}

const watching: { off?: () => void } = {}

function ensureWatching(backend: ConnectorsBackend): void {
  if (watching.off || !backend.watch) return
  watching.off = backend.watch(() => connectorsQuery.invalidate())
}


export const connectorsQuery = createQuery<ConnectorRow[]>('mcpConnectors', async () => {
  const backend = connectorsBackend()
  ensureWatching(backend)
  return backend.list()
})

function rowOf(id: string): ConnectorRow | undefined {
  return connectorsQuery.get().data?.find((item) => item.id === id)
}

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

export const logoutConnectorMutation = createMutation<string, void>('mcpConnectors.logout', {
  key: (id) => id,
  run: async (id) => {
    await connectorsBackend().logout?.(id)
  },
  settle: () => connectorsQuery.invalidate(),
})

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

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetConnectorsSettings()
  })
}
