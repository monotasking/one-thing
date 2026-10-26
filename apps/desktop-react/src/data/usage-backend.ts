import type { Query } from './kernel'

/**
 * **设置页「用量」的数据层接缝**(10-26)。只有新后端有跨会话的用量读数(契约 `cost` 的 `usage`:按本机日子汇总 token 与花费,
 * 可按天 / 服务商 / 模型分),所以只有一套实现 `next/usage-next.ts`,由 `usage-source.ts` 经 `chooseBackend({ next })` 挑;页表那一行
 * 自述 `nextOnly`。
 *
 * 一格读数是一段日子(近 7 / 30 / 90 天)的整份:每天一行(没有请求的日子也有一行,全是 0 —— 柱子之间不该因为没花钱就跳过一天)、
 * 按服务商与按模型两张分项表、合计。三张表一次取齐,切「按服务商 / 按模型」不再问后端。
 */

/** 一段日子:近几天(含今天)。 */
export type UsageRangeDays = 7 | 30 | 90

export const USAGE_RANGES: readonly UsageRangeDays[] = [7, 30, 90]

export interface UsageTotals {
  readonly requests: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedInputTokens: number
  readonly reasoningTokens: number
  /** 美元。没有单价的请求不计在里面(`unpriced` 是它们的次数)。 */
  readonly usd: number
  readonly unpriced: number
}

export interface UsageRow extends UsageTotals {
  /** 按天:`YYYY-MM-DD`;按服务商:服务商 id;按模型:`服务商/模型`。 */
  readonly key: string
  /** 分项表上那一行叫什么:服务商的名字(名册里查不到就是 id);按模型是「服务商名字 · 模型」;按天与 key 相同。 */
  readonly label: string
}

export interface UsageView {
  readonly from: string
  readonly to: string
  /** 一天一行,按日期升序,`from` 到 `to` 每天都在。 */
  readonly days: readonly UsageRow[]
  readonly byProvider: readonly UsageRow[]
  readonly byModel: readonly UsageRow[]
  readonly total: UsageTotals
}

export interface UsageBackend {
  /** 近几天的读数(一段日子一格;又记了一笔花费就后台对账,不清屏)。 */
  report(days: UsageRangeDays): Query<UsageView>
}

/** token 一共几个(输入 + 输出;缓存输入与推理是它们里面的一部分,不另加)。 */
export function tokensOf(totals: UsageTotals): number {
  return totals.inputTokens + totals.outputTokens
}
