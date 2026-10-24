import type { ProviderQuota } from '@shared/contracts/quota'

/**
 * **读数这一面的接缝**(S4-b 笔 8;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2、§6 笔 8)。
 *
 * `meter-source.ts` 里随后端而变的是:读数从哪来(旧:`usage.getSession` + `sessions.getTokenUsage`;新:
 * `session.budget` + `cost.session`)、什么推送说明它旧了(旧:账本活事件里的 `run/end` 与 `session/compacted`;
 * 新:同两种记录,外加 `cost.updated` 就地换数)、配额那几行有没有(旧有;新后端的额度以后按服务商加,U48 ④,
 * 读数卡不画那一行)。这几件经这里走,旧的在 `meter-backend-legacy.ts`,新的在 `next/meter-next.ts`,只在
 * `backends.ts` 挑;「谁在看哪一条」那张引用账与窗口那一格(问 models 那一面)留在 `meter-source.ts`,两套共用。
 *
 * 屏幕形状(`MeterView`、`QuotaFacts`)也在这里:两套实现都把各自的事实摆成它,环与明细卡只认它。
 * 读法是一组 hook(`reads`),理由与 `models-backend.ts` 文件头那段相同。
 */
export interface MeterBackend {
  /**
   * 一块面板挂上来、引用已经记上之后:订上推送(整台一条,订过不再订)、让首屏先走、确保问过这一条。
   * `isWatching` 答「这条会话此刻还有没有人在看」—— 等的那几拍里那块面板下场了,这一发就作废。
   */
  watch: (sessionId: string, isWatching: (sessionId: string) => boolean) => Promise<void>
  /** 整台一块面板都不剩了:退掉推送订阅。 */
  unwatchAll: () => void
  /** 悬停开卡那一眼要是最新的:再问一次这一条。 */
  refetch: (sessionId: string) => Promise<void>
  /** 测试与 HMR:退订、缓存归零。 */
  reset: () => void
  /** 组件侧的读法(一组 hook)。 */
  readonly reads: MeterReads
}

export interface MeterReads {
  /** 这条会话的六格。窗口那一格由调用方从 models 那一面问来(它的产地),这里只拼进去。 */
  useView: (sessionId: string, windowTokens: number | null) => MeterView
  /** 这块面板那一家此刻的配额事实;这一侧没有配额时恒 `{ key: '', facts: null }`(卡上不画那几行)。 */
  useQuotaFacts: (sessionId: string) => { key: string; facts: QuotaFacts | null }
}

/** 屏幕要的六格。**每一格都可以是 null,null 就是「不知道」。** */
export interface MeterView {
  /** 有没有任何一格拿到了。false = 整张卡与环都是缺席态。 */
  present: boolean
  /** 这一轮送进模型的 token。 */
  contextUsed: number | null
  /** 模型窗口(provider 目录里的 context_length)。 */
  contextMax: number | null
  tokensIn: number | null
  tokensOut: number | null
  /** 本地估算的本会话计费。 */
  costUsd: number | null
  /** 厂商自己报的价(OpenRouter / xAI 才有)。**与上面那格并存,不覆盖**。 */
  providerCostUsd: number | null
  /** 命中率(整数百分比)。分母为 0 = null = 这一行不画。 */
  cacheHitPct: number | null
}

export const EMPTY_VIEW: MeterView = {
  present: false,
  contextUsed: null,
  contextMax: null,
  tokensIn: null,
  tokensOut: null,
  costUsd: null,
  providerCostUsd: null,
  cacheHitPct: null,
}

/**
 * 读数卡上的配额那几行的事实。**「这一发会用哪条凭证」由后端答**(密钥策略的只读
 * `decide`),所以键里只有空间与 provider,凭证 id 在答案里(推送据它认领)。
 *
 * 取数时机(与后端 `QuotaService` 同一张表,这边只做壳那一半):
 *  - 这一块面板挂上、首屏让过之后 `ensure()` 一次(圆环的警示色要有数可判);
 *  - 悬停开卡 `invalidate()` —— **不是** force:后端 60 秒缓存说了算,卡片开一次不白问一次;
 *  - 之后全靠推送(`provider:quota`):run 结束后的去抖重问、响应头被动源,后端取到就推;
 *  - **空闲不轮询**;取数中照显上次的值(kernel 律②,不闪「加载中」)。
 */
export interface QuotaFacts {
  providerId: string
  quota: ProviderQuota
  credentialId?: string
  /**
   * 服务商不支持配额时卡上画的那一行:本月这一家的本地估算花费(USD,账本月桶按 provider
   * 过滤)。支持配额时恒 null(不问账本);问账本失败也是 null(那一行不出)。
   */
  localMonthUsd: number | null
}
