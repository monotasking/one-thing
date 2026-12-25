import { useEffect } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { mcpContract, type McpContract, type McpServerCard } from '@onething/contract/mcp'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import { backendHas } from '../../platform/backend-capabilities'
import { createQueryFamily, useQuery, type QueryFamily } from '../kernel'
import type { ConnectorEntry, ToolCatalog, ToolCatalogBackend, ToolCatalogEntry, ToolCatalogSlot } from '../tool-catalog'
import { changedTaskIdOf, type NextStreamFeed } from './session-task-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'


export interface NextToolCatalogDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly mcp: () => Promise<ContractClient<McpContract>> | null
  readonly stream: () => NextStreamFeed
}

const DEFAULT_DEPS: NextToolCatalogDeps = {
  session: () => nextApi(sessionContract),
  mcp: () => (backendHas(mcpContract.id) ? nextApi(mcpContract) : null),
  stream: nextStream,
}

const CONNECTOR_HOST_TOOL = 'bash'

export function connectorsOf(items: readonly ToolCatalogEntry[], servers: readonly McpServerCard[]): ConnectorEntry[] {
  if (!items.some((item) => item.name === CONNECTOR_HOST_TOOL && item.onSurface)) return []
  return servers.filter((server) => server.status === 'connected').map(({ id, name, tools }) => ({ id, name, actions: tools.length }))
}

export class NextToolCatalog implements ToolCatalogBackend {
  readonly query: QueryFamily<ToolCatalog>
  readonly catalog: ToolCatalogSlot
  readonly #deps: NextToolCatalogDeps
  #offs: Array<() => void> | undefined

  constructor(deps: NextToolCatalogDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.query = createQueryFamily<ToolCatalog>('next.toolCatalog', async (ctx) => {
      const [{ items }, { servers }] = await Promise.all([
        deps.session().then((client) => client.queries.tools({ sessionId: ctx.key })),
        deps.mcp()?.then((client) => client.queries.servers({})) ?? { servers: [] },
      ])
      return { items, connectors: connectorsOf(items, servers) }
    })
    this.catalog = {
      useCatalog: (sessionId, active) => {
        const query = this.query.get(sessionId)
        useEffect(() => {
          if (!sessionId || !active) return
          this.listen()
          void query.ensure()
        }, [sessionId, active, query])
        const catalog = useQuery(query).data
        return sessionId ? catalog : undefined
      },
    }
  }

  listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    const known = (sessionId: string) => this.query.keys().includes(sessionId)
    this.#offs = [
      stream.onSignal('task.changed', (payload) => {
        const sessionId = changedTaskIdOf(payload)
        if (known(sessionId)) this.query.invalidate(sessionId)
      }),
      stream.onSignal('mcp.status', () => this.query.invalidate()),
      stream.onReady(({ first }) => {
        if (!first) this.query.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.query.reset()
  }
}

const holder: { catalog?: NextToolCatalog } = {}

export function nextToolCatalog(): NextToolCatalog {
  holder.catalog ??= new NextToolCatalog()
  return holder.catalog
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    holder.catalog?.close()
    holder.catalog = undefined
  })
}
