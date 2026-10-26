import { useCallback } from 'react'
import { create } from 'zustand'

/**
 * **这台壳连着的后端挂了哪些契约 —— 「这一行画不画 / 这一项起不起」的唯一读法**(S4-b 笔 12;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 12、§1 B 组清单)。
 *
 * 新后端答得出自己挂了哪些契约(`backend.status` 的 `contracts`,一份契约一个 id:`session`、`models`、`git` …);
 * 旧后端没有这件事,当它全有。凡是「按能力枚举」的表 —— Dock 瓦表(`stage/items.ts`)、设置页表
 * (`content/settings/pages.tsx`)、输入框顶条表(`composer/strips/index.ts`)、`main.tsx` 的启动表 —— 每一行自述
 * `requires`(要哪份契约),读表的人问这里一句;表里没有一处写「新后端下怎样」,核心也不点名任何能力。
 * 还没接上新后端的面板与项(B 组的检索、音乐、待办、宠物、ACP、AI 操作工作台,以及浏览器这类实现还走旧接口的)
 * 在新后端下**不画、不起**(目录瓦 S4-d 接上了,说 `workspace`;工作区瓦 10-26 接上了,说 `spaces`)。
 *
 * ── 谁落定它 ────────────────────────────────────────────────────────────
 * 只有 `platform/connection.ts`:连通那一刻,新后端那一支拿探针答的契约清单落定;旧后端那一支落定成「全有」。
 * 落定之前答「全有」(与 `backend-kind.ts` 落定之前答 `legacy` 同一个口径)—— 所以读它的人与挑数据层实现的人
 * 一样排在连通之后(`main.tsx` 在连通之后才挂载 React、才起启动表)。这里**不读**「连的是哪一种后端」那一格(`./backend-kind.ts`,只许白名单上那几处读),
 * 而「有哪些契约」是连通那一刻的另一件事实,由同一处落定。
 *
 * ── 两种 id,一条规矩(10-24 定)──────────────────────────────────────────
 *  · `LEGACY_RPC`:旧后端的 `/api/rpc` 信封。新后端不挂它(U21:没有集中的 RPC 信封),旧后端下恒有。
 *    **凡是实现还走旧接口的行,一律自述它** —— 不管新后端有没有同名的契约:新后端挂着 `git` 不等于壳里那块改动面
 *    已经会说 `git`,照契约名声明就会在新后端下画出一块点进去报错的面。
 *  · 新世界的契约 id(`packages/contract/*.ts` 的 `defineContract(id, …)`):**接上新后端的那一天**,把那一行的
 *    `requires` 从 `LEGACY_RPC` 换成它真在说的那份契约(会话总览说 `session`,终端说 `terminal`,改动说 `git`)。
 *  · 缺席:什么都不要(壳本地的事:通知、设置外壳、所有应用、Dock / 打开方式 / 快捷键这类本机偏好)。
 */

/** 旧后端的 `/api/rpc` 信封(见文件头「两种 id」)。 */
export const LEGACY_RPC = 'legacy-rpc'

/** 有哪些契约。`'all'` = 旧后端(或还没落定)。 */
export type BackendContracts = 'all' | ReadonlySet<string>

interface BackendCapabilitiesState {
  readonly contracts: BackendContracts
}

/**
 * 落定的那一格。它是**这个进程**的事实(一程只连一台后端),不是这个模块实例的:热更换掉这只模块时把它带过去
 * (`import.meta.hot.data`),否则热更之后 B 组的瓦会在新后端下冒出来。
 */
const carried = import.meta.hot?.data?.backendContracts as BackendContracts | undefined

export const useBackendCapabilities = create<BackendCapabilitiesState>(() => ({ contracts: carried ?? 'all' }))

/** 落定。只有 `platform/connection.ts` 调(以及测试)。 */
export function settleBackendContracts(contracts: 'all' | readonly string[]): void {
  useBackendCapabilities.setState({ contracts: contracts === 'all' ? 'all' : new Set(contracts) })
}

/**
 * 纯判据:`requires` 缺席 = 什么都不要(壳本地的事),一律有;否则看那份契约挂没挂。
 *
 * `nextOnly`(S4-c 扩展页立):这一行**只有新后端那一套实现**(旧后端没有这件事,`chooseBackend` 只交 `next`)。
 * 旧后端答的是「全有」,只靠 `requires` 挡不住它在旧后端下冒出来,所以行自述这一格;旧后端(`'all'`)下这种行不画,
 * 新后端下照旧看 `requires` 那份契约挂没挂。
 */
export function hasContractIn(contracts: BackendContracts, requires: string | undefined, nextOnly?: boolean): boolean {
  if (contracts === 'all') return nextOnly !== true
  if (requires === undefined) return true
  return contracts.has(requires)
}

/** 判据的形:一行的 `requires` 与它自述的 `nextOnly`。 */
export type BackendHas = (requires: string | undefined, nextOnly?: boolean) => boolean

/** 此刻有没有这份契约(取动作的读法:启动表、召唤一块瓦那一下)。 */
export function backendHas(requires: string | undefined, nextOnly?: boolean): boolean {
  return hasContractIn(useBackendCapabilities.getState().contracts, requires, nextOnly)
}

/** 组件侧的读法:交回一只判据(清单不换它就不换,照它 memo 的下游不白重算),契约清单落定 / 换了时重渲。 */
export function useBackendHas(): BackendHas {
  const contracts = useBackendCapabilities((state) => state.contracts)
  return useCallback((requires: string | undefined, nextOnly?: boolean) => hasContractIn(contracts, requires, nextOnly), [contracts])
}

if (import.meta.hot) {
  import.meta.hot.dispose((data: { backendContracts?: BackendContracts }) => {
    data.backendContracts = useBackendCapabilities.getState().contracts
  })
}
