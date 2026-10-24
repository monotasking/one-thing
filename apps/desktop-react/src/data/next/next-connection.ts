import { Client, type ContractClient } from '@onething/client-next/client-next-client'
import { Transport } from '@onething/client-next/client-next-transport'
import { backendContract } from '@onething/contract/backend'
import type { Contract } from '@onething/contract/contract-define'

/**
 * **这台壳与新后端之间那一条线**(S4-b 笔 2;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 2)。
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
 * **崩溃重拉后端口与 token 都会换**(U44 ④):订 `host:backend-state` 的 `connection`、换一只 `Transport`
 * 是笔 4 的事;今天这条线只在启动时接一次。
 */

export interface NextConnection {
  readonly baseUrl: string
  readonly transport: Transport
  readonly client: Client
}

/**
 * 那一份连接,加「连上之前就来要的人」。一个 `const` 持有器而不是模块级 `let`(import 不做事);
 * 热更换掉这只模块时把连接带过去(它是这个进程的事实,不是这个模块实例的),等着的人随旧模块一起丢。
 */
const holder: { current?: NextConnection; waiters: Array<(connection: NextConnection) => void> } = {
  current: import.meta.hot?.data?.nextConnection as NextConnection | undefined,
  waiters: [],
}

/**
 * 浏览器里 `window.fetch` 不能脱开 `window` 调:`Transport` 把它存成自己的一格再 `this.doFetch(...)`,
 * `this` 换成了 Transport 实例,Chromium 当场抛 `Illegal invocation`。包一层箭头,每次都从全局现取。
 */
const browserFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)

/**
 * 接上新后端。`token` 缺席是浏览器壳(dev 代理补 Bearer);重复调用以最后一次为准、并叫醒等着的人。
 */
export function connectNext(options: { baseUrl: string; token?: string; fetch?: typeof fetch }): NextConnection {
  const transport = new Transport({ baseUrl: options.baseUrl, token: options.token ?? '', fetch: options.fetch ?? browserFetch })
  const connection: NextConnection = { baseUrl: options.baseUrl, transport, client: new Client(transport) }
  holder.current = connection
  const waiters = holder.waiters.splice(0)
  for (const wake of waiters) wake(connection)
  return connection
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
  holder.current = undefined
  holder.waiters.length = 0
}

if (import.meta.hot) {
  import.meta.hot.dispose((data: { nextConnection?: NextConnection }) => {
    data.nextConnection = holder.current
  })
}
