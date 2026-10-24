import { Client, type ContractClient } from '@onething/client-next/client-next-client'
import { Transport } from '@onething/client-next/client-next-transport'
import { backendContract } from '@onething/contract/backend'
import type { Contract } from '@onething/contract/contract-define'
import { onBackendHostStateChange, readBackendHostState } from '../../platform/host'

/**
 * **这台壳与新后端之间那一条线**(S4-b 笔 2 立,笔 4 跟着后端换地址;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md`
 * §3、§6 笔 2 / 笔 4)。
 *
 * 只引 `@onething/client-next` 的 client 与 transport 两个子路径 —— 总入口带着 `node:fs`(发现文件那一面
 * 是 node 专用的),进渲染层就是一包打不出来;`discovery` 同理。两道门钉着
 * (`scripts/next-gate/old-import-gate.mjs` 与 `scripts/headless-boundary-check.ts`:旧壳里只有 `data/next/**`
 * 许引契约与这两个子路径)。
 *
 * 谁造它:`platform/connection.ts` 在连通那一刻(宿主答了 `backend: 'next'`)调 `connectNext`;之后数据层的
 * 新实现经 `nextApi(契约)` 拿有类型的调用、经 `whenNextConnected()` 拿传输(全局流用)。这台壳一程只连
 * 一台后端,所以这一份住在模块里(与旧壳的 `onethingClient()` 同一条判词:那是**壳**的事实,不是包的)。
 *
 * ── 后端换了地址(U44 ④,笔 4)───────────────────────────────────────────
 * 新后端崩溃重拉之后端口与 token 都会换,`host:connection` 那一次性的答案就过期了。主进程把此刻的地址放在后端状态的
 * `connection` 一格里推过来(`host:backend-state`,`electron/main.ts` 的 `hostStateOf`);`connectNext` 接上之后就订它
 * (外加问一次,推送可能早于订上):地址或 token 变了就换一只 `Transport`(连同 `Client`),告诉 `onNextConnectionChange`
 * 的订阅者 —— 全局流(`next-stream.ts`)据此掐掉当前那条 fetch、连到新地址,`ready` 之后各机器走同一套补齐。
 * 之后的 `nextApi` 拿到的就是新的那一只;已经在飞的调用照旧打在旧地址上、照旧失败(它们本来就该失败)。
 * 浏览器壳没有那条推送口:订到的是一个 noop,地址永远是本页 origin。
 */

/** 一份地址(后端状态里 `connection` 那一格的形)。 */
export interface NextAddress {
  readonly baseUrl: string
  readonly token?: string
}

/** 地址的来源:订上就交一个退订;地址一来就叫 `listener`(同一份可以重复来,这里自己判变没变)。 */
export type NextAddressFeed = (listener: (address: NextAddress) => void) => () => void

/**
 * 缺省的来源:主进程推来的后端状态里那一格,外加问一次此刻的(页面加载时那一推可能早于这里订上)。
 * 没有宿主(浏览器壳)两样都是空的。
 */
export const hostAddressFeed: NextAddressFeed = (listener) => {
  let live = true
  const off = onBackendHostStateChange((state) => {
    if (state.connection) listener(state.connection)
  })
  void readBackendHostState()
    .then((state) => {
      if (live && state?.connection) listener(state.connection)
    })
    .catch(() => undefined)
  return () => {
    live = false
    off()
  }
}

export interface NextConnection {
  readonly baseUrl: string
  /** 空串 = 浏览器壳(dev 代理补 Bearer)。 */
  readonly token: string
  readonly transport: Transport
  readonly client: Client
}

/**
 * 那一份连接,加「连上之前就来要的人」。一个 `const` 持有器而不是模块级 `let`(import 不做事);
 * 热更换掉这只模块时把连接带过去(它是这个进程的事实,不是这个模块实例的),等着的人随旧模块一起丢。
 */
const holder: {
  current?: NextConnection
  waiters: Array<(connection: NextConnection) => void>
  /** 换地址的订阅者(全局流)。 */
  changes: Set<(connection: NextConnection) => void>
  /** 正订着的地址来源的退订;没订 = undefined。 */
  unfollow?: () => void
  /** 造 `Transport` 用的 fetch(连通时给的那一只;换地址时沿用)。 */
  fetch?: typeof fetch
} = {
  current: import.meta.hot?.data?.nextConnection as NextConnection | undefined,
  waiters: [],
  changes: new Set(),
}

/**
 * 浏览器里 `window.fetch` 不能脱开 `window` 调:`Transport` 把它存成自己的一格再 `this.doFetch(...)`,
 * `this` 换成了 Transport 实例,Chromium 当场抛 `Illegal invocation`。包一层箭头,每次都从全局现取。
 */
const browserFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)

/**
 * 接上新后端。`token` 缺席是浏览器壳(dev 代理补 Bearer);重复调用以最后一次为准、并叫醒等着的人。
 * 接上之后订地址来源(缺省 `hostAddressFeed`,`follow: null` 不订);重复调用换掉上一次的订阅。
 */
export function connectNext(options: { baseUrl: string; token?: string; fetch?: typeof fetch; follow?: NextAddressFeed | null }): NextConnection {
  holder.fetch = options.fetch ?? browserFetch
  const connection = install({ baseUrl: options.baseUrl, ...(options.token ? { token: options.token } : {}) })
  const waiters = holder.waiters.splice(0)
  for (const wake of waiters) wake(connection)
  holder.unfollow?.()
  holder.unfollow = undefined
  const follow = options.follow === undefined ? hostAddressFeed : options.follow
  if (follow) holder.unfollow = follow(moveTo)
  return connection
}

function install(address: NextAddress): NextConnection {
  const transport = new Transport({ baseUrl: address.baseUrl, token: address.token ?? '', fetch: holder.fetch ?? browserFetch })
  const connection: NextConnection = { baseUrl: address.baseUrl, token: address.token ?? '', transport, client: new Client(transport) }
  holder.current = connection
  return connection
}

/** 地址来源说了一份地址:与手里的不同(地址或 token)才换,并告诉订阅者。 */
function moveTo(address: NextAddress): void {
  const current = holder.current
  if (!current || (current.baseUrl === address.baseUrl && current.token === (address.token ?? ''))) return
  const next = install(address)
  for (const listener of [...holder.changes]) {
    try {
      listener(next)
    } catch {
      // 一个订阅者炸掉不拖累下一个。
    }
  }
}

/** 订「换地址了」(换完才叫,交的是新的那一份)。 */
export function onNextConnectionChange(listener: (connection: NextConnection) => void): () => void {
  holder.changes.add(listener)
  return () => void holder.changes.delete(listener)
}

/** 连上了就当场给;还没连上就等 `connectNext`。 */
export function whenNextConnected(): Promise<NextConnection> {
  if (holder.current) return Promise.resolve(holder.current)
  return new Promise((resolve) => holder.waiters.push(resolve))
}

/** 某一份契约的有类型调用(`session`、`backend` …)。 */
export async function nextApi<C extends Contract>(contract: C): Promise<ContractClient<C>> {
  const connection = await whenNextConnected()
  return connection.client.of(contract)
}

/** 连通探针:一次 `backend.status` 往返(代替旧壳的 `sessions.list`)。答它报的契约名单。 */
export async function probeNextBackend(): Promise<readonly string[]> {
  const backend = await nextApi(backendContract)
  const status = await backend.queries.status({})
  return status.contracts
}

/** 测试用:回到没连过的干净态。 */
export function resetNextConnection(): void {
  holder.unfollow?.()
  holder.unfollow = undefined
  holder.current = undefined
  holder.fetch = undefined
  holder.waiters.length = 0
  holder.changes.clear()
}

/*
 * 热更:连接是这个进程的事实,带过去;地址来源的订阅住在这个模块实例上,退掉,新模块实例接着订(它拿到的是带过去的
 * 那一份,地址再换照样跟)。
 */
if (holder.current && import.meta.hot?.data?.nextFollowing === true) holder.unfollow = hostAddressFeed(moveTo)

if (import.meta.hot) {
  import.meta.hot.dispose((data: { nextConnection?: NextConnection; nextFollowing?: boolean }) => {
    data.nextConnection = holder.current
    data.nextFollowing = holder.unfollow !== undefined
    holder.unfollow?.()
    holder.unfollow = undefined
  })
}
