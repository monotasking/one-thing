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

/**
 * **新后端那一套工具目录**(10-26;接缝 `../tool-catalog.ts`,由 `data/backends.ts` 挑)。契约:`session.tools`(读,一条会话一份:
 * 每只工具与每个含按需工具的集合,带说明、来源、在不在工具面上、加载过没有)、`session.loadTools`(点名加载)。
 *
 * ── 读:一族 query,键 = 会话 id ─────────────────────────────────────────────
 * 谁在看谁 `ensure()`:`@` 抽屉开着的那一刻、「这一轮带了什么」抽屉开着的时候。三种推送标脏(有人在看就后台补拉、
 * 不清屏):`session.environment-changed`(工具面变了:换了对话规则、连接器连上或断开、加载了)、账本记录 `tools/loaded`
 * (模型自己加载的、别处点名的)、流断过又接上(整族)。
 *
 * ── 写 ───────────────────────────────────────────────────────────────────
 * 点名加载:乐观先把点名的那几项与它们展开出的工具记成加载过,再 `session.loadTools`;成了标脏对账;败了回滚 + 通知
 * (后端原话,比如「登记表里没有这些工具」)。
 *
 * ── 一份,大家读 ─────────────────────────────────────────────────────────
 * `@` 抽屉与「这一轮带了什么」读的是同一份:`nextToolCatalog()` 交全进程那一只(一个 `const` 持有器,第一次要的时候才造)。
 */

export interface NextToolCatalogDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => NextStreamFeed
}

const DEFAULT_DEPS: NextToolCatalogDeps = {
  session: () => nextApi(sessionContract),
  stream: nextStream,
}

/** 契约那一项 → 屏幕的形。 */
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

/** 点名加载之后这份目录的样子(乐观补丁):点名的那几项,与它们展开出的按需工具,记成加载过。 */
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

  /** 订上推送(幂等:订过就不再订)。 */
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

  /** 退订、整族归零(热更与测试用)。 */
  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.query.reset()
  }
}

/** 全进程那一只(见文件头「一份,大家读」)。 */
const holder: { catalog?: NextToolCatalog } = {}

export function nextToolCatalog(): NextToolCatalog {
  holder.catalog ??= new NextToolCatalog()
  return holder.catalog
}

/** **HMR 退役**:那只的订阅与缓存住在这个模块实例上,热更时复用它自己的 `close()` 收掉。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    holder.catalog?.close()
    holder.catalog = undefined
  })
}
