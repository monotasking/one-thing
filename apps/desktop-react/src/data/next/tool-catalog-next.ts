import { useEffect } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { sessionContract, type SessionContract, type ToolCatalogItem } from '@onething/contract/session'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { createMutation, createQueryFamily, useQuery, type Mutation, type QueryFamily } from '../kernel'
import type { ToolCatalog, ToolCatalogBackend, ToolCatalogEntry, ToolCatalogSlot, ToolLoad } from '../tool-catalog'
import type { NextStreamFeed } from './environment-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'


export interface NextToolCatalogDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => NextStreamFeed
}

const DEFAULT_DEPS: NextToolCatalogDeps = {
  session: () => nextApi(sessionContract),
  stream: nextStream,
}

export function catalogEntryOf(item: ToolCatalogItem): ToolCatalogEntry {
  return {
    name: item.name,
    kind: item.kind,
    description: item.description,
    origin: item.origin,
    members: item.members,
    onDemand: item.tier === 'on-demand',
    onSurface: item.onSurface,
    loaded: item.loaded,
  }
}

export function withLoaded(catalog: ToolCatalog, names: readonly string[]): ToolCatalog {
  const named = new Set(names)
  const byName = new Map(catalog.items.map((item) => [item.name, item]))
  const loadedTools = new Set(catalog.items.filter((item) => item.kind === 'tool' && item.loaded).map((item) => item.name))
  for (const name of names) {
    const item = byName.get(name)
    for (const id of item?.kind === 'set' ? item.members : [name]) loadedTools.add(id)
  }
  const onDemandIds = (item: ToolCatalogEntry) => (item.kind === 'set' ? item.members.filter((id) => byName.get(id)?.onDemand) : item.onDemand ? [item.name] : [])
  const items = catalog.items.map((item) => {
    const ids = onDemandIds(item)
    const loaded = item.loaded || named.has(item.name) || (ids.length > 0 && ids.every((id) => loadedTools.has(id)))
    return loaded === item.loaded ? item : { ...item, loaded }
  })
  return { ...catalog, items }
}

export class NextToolCatalog implements ToolCatalogBackend {
  readonly query: QueryFamily<ToolCatalog>
  readonly catalog: ToolCatalogSlot
  readonly #deps: NextToolCatalogDeps
  #offs: Array<() => void> | undefined

  constructor(deps: NextToolCatalogDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.query = createQueryFamily<ToolCatalog>('next.toolCatalog', async (ctx) => {
      const answer = await (await deps.session()).queries.tools({ sessionId: ctx.key })
      return { loadable: answer.loadable, items: answer.items.map(catalogEntryOf) }
    })
    const load: Mutation<ToolLoad, void> = createMutation('next.toolCatalog.load', {
      key: ({ sessionId }) => sessionId,
      optimistic: ({ sessionId, names }) => this.query.get(sessionId).patch((catalog) => (catalog ? withLoaded(catalog, names) : catalog)),
      run: async ({ sessionId, names }) => {
        await (await deps.session()).commands.loadTools({ sessionId, names: [...names] })
      },
      settle: (_result, { sessionId }) => this.query.invalidate(sessionId),
      onError: (error, { names }) => {
        notify({ level: 'warn', source: 'session.loadTools', title: t('toolCatalog.loadFailed', { name: names.join('、') }), body: error.message, detail: error.message })
      },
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
      load,
    }
  }

  listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    const known = (sessionId: string) => this.query.keys().includes(sessionId)
    this.#offs = [
      stream.onSignal('session.environment-changed', (payload) => {
        const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId
        if (typeof sessionId === 'string' && known(sessionId)) this.query.invalidate(sessionId)
      }),
      stream.onRecord((sessionId, record) => {
        if (record.type === 'tools/loaded' && known(sessionId)) this.query.invalidate(sessionId)
      }),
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
