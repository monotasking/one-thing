import type { ProxySettings, TestProxyResponse } from '@shared/ipc/settings'

/**
 * **「网络」设置页(出网代理)的数据层接缝**(正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)。
 *
 * 页上要后端答的只有三件:此刻的代理设置、存一份、测一次连接。两套实现:
 *  · 旧后端 `network-settings-backend-legacy.ts`:`settings` RPC 域的整份 `AppSettings` 读写(当场读一份新的 → 换掉
 *    `network.proxy` 一格 → 整份写回)与 `testProxy`;
 *  · 新后端 `next/network-settings-next.ts`:扩展 proxy 的契约(`proxy.state` / `proxy.set` / `proxy.test`)。
 * 挑哪一套只在 `network-settings-source.ts` 经 `chooseBackend` 判;草稿、防抖、校验、测试结果作废那几条规矩留在
 * source 里,两套共用。
 *
 * 失败一律抛 `Error`,`message` 是一句给人看的话(调用方的 query / mutation 原样画出来)。
 */
export interface ProxyView extends ProxySettings {
  /**
   * 设置里从没存过,此刻出网照的是后端启动时的环境变量(`HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`),页上的三格就是
   * 环境变量里的值。只有新后端答得出这件事;旧后端恒缺席。用户在页上改任何一格、存下去之后就以设置为准。
   */
  readonly fromEnvironment?: boolean
}

export interface NetworkSettingsBackend {
  /** 此刻的代理设置。 */
  read(): Promise<ProxyView>
  /** 存一份(已校验、已去掉首尾空白),答存完之后的样子。 */
  save(proxy: ProxySettings): Promise<ProxyView>
  /** 经此刻出网的那条路测一次连接(页上只在设置已保存时允许测,所以测的就是 `proxy` 这一份)。 */
  test(proxy: ProxySettings): Promise<TestProxyResponse>
}
