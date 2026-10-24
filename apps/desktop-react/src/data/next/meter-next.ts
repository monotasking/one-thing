import { useMemo } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { costContract, type CostContract, type CostSummary } from '@onething/contract/cost'
import { sessionContract, type SessionBudget, type SessionContract } from '@onething/contract/session'
import { whenFirstScreen } from '../first-screen'
import { createQueryFamily, useQuery } from '../kernel'
import type { QueryFamily } from '../kernel'
import { EMPTY_VIEW } from '../meter-backend'
import type { MeterBackend, MeterReads, MeterView, QuotaFacts } from '../meter-backend'
import type { NextStreamFeed } from './environment-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'

/**
 * **新后端那一套读数实现**(S4-b 笔 8;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 8)。
 * 接缝是 `../meter-backend.ts` 的 `MeterBackend`,由 `data/backends.ts` 挑。
 *
 * 铁律照旧(旧那一侧文件头的第一段):**只画真拿得到的数**,拿不到的是缺席,不是 0 也不是编出来的默认值。
 *
 * ── 两个产地,一次往返各拿一半(各兜各的,整发永不 reject)───────────────
 *  · `session.budget` → 上下文那一格:最近一次模型请求送进去多少 token。取 `max(估算, 服务商报的输入)` ——
 *    与旧那一侧「两格里大的那个」同一个口径(估算按上一次真数校准过;有的服务商报的输入不含读缓存的那部分,
 *    取大的那个才是「模型这一轮真的看见了多少」)。还没发过一次请求 = 缺席;
 *  · `cost.session` → 花费那一格:这条会话到现在花了多少美元。**有一笔请求没有单价**(`unpriced > 0`)时这一格
 *    缺席 —— 总额只是有单价的那几笔之和,画出来会少算,那是编;一笔都没跑过是真的 0。
 * 窗口那一格(分母)由 `meter-source.ts` 从 models 那一面问来(模型卡的 `contextWindow`)。
 * 旧那一侧的 tokens ↑↓、厂商报价、缓存命中率三行在新契约里没有按会话的产地(`cost.session` 不带 token 数),
 * 缺席 = 那几行不画;配额那几行不画(额度以后按服务商加,U48 ④)。
 *
 * ── 刷新时机 ─────────────────────────────────────────────────────────────
 *  1. 一块面板挂上来:让首屏先走,再 `ensure()`(与旧那一侧同一条纪律,判据在 `data/first-screen.ts`);
 *  2. 账本说这一轮完了(`run/end`)或压缩过了(`session/compacted`):标脏 —— 有人在看就后台补拉,不清屏;
 *  3. **`cost.updated` 来了就地换数**:花费那一格当场换成信号里的总额(`totalUsd`)、请求数加一、没单价的那一笔
 *     记进 `unpriced`,不发请求;手里还没有这一格就只标脏(有人在看就去问);
 *  4. 悬停开卡:再问一次;
 *  5. 流断过又接上:整族标脏(断线那一段的信号不补)。
 * 推送是全局一条流、广播所有会话:按记录 / 信号自己说的会话认格,没建过的格不建(没人问过的会话不占缓存)。
 */

export interface NextMeterDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly cost: () => Promise<ContractClient<CostContract>>
  readonly stream: () => NextStreamFeed
}

const DEFAULT_DEPS: NextMeterDeps = {
  session: () => nextApi(sessionContract),
  cost: () => nextApi(costContract),
  stream: nextStream,
}

/** 一条会话此刻的读数事实。两半各自可缺席 —— 一半失败不该把另一半也抹掉。 */
export interface NextMeterFacts {
  readonly sessionId: string
  /** 最近一次模型请求的预算;null = 还没发过一次请求,或这一半没答上话。 */
  readonly budget: SessionBudget | null
  /** 这条会话的花费;null = 这一半没答上话。 */
  readonly cost: CostSummary | null
}

/** `cost.updated` 的载荷(契约 `costContract.signals['cost.updated']`)。 */
export interface CostUpdate {
  readonly sessionId: string
  readonly runId: string
  readonly purpose: string
  readonly usd: number | null
  readonly totalUsd: number
}

/* ── 纯判据 ────────────────────────────────────────────────────────────── */

/** 非有限数 / 负数一律读作缺席。**0 是真值**。 */
function readCount(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

/** 最近一次请求送进去多少 token:估算与服务商报的输入里大的那个(见文件头)。 */
export function contextUsedOfBudget(budget: SessionBudget | null): number | null {
  if (!budget) return null
  const counted = readCount(budget.budget.totalTokens)
  const reported = readCount(budget.usage?.inputTokens)
  if (counted === null) return reported
  if (reported === null) return counted
  return Math.max(counted, reported)
}

/** 花费那一格:有一笔没单价就缺席(见文件头);金额不是有限的非负数也缺席。 */
export function costUsdOf(cost: CostSummary | null): number | null {
  if (!cost || cost.unpriced > 0) return null
  return Number.isFinite(cost.usd) && cost.usd >= 0 ? cost.usd : null
}

/** 事实 → 屏幕的六格。`windowTokens` 由调用方从 models 那一面问来。`facts` 为 null = 整张卡缺席。 */
export function nextMeterViewOf(facts: NextMeterFacts | null, windowTokens: number | null): MeterView {
  if (!facts) return EMPTY_VIEW
  return {
    present: facts.budget !== null || facts.cost !== null,
    contextUsed: contextUsedOfBudget(facts.budget),
    contextMax: windowTokens !== null && windowTokens > 0 ? windowTokens : null,
    tokensIn: null,
    tokensOut: null,
    costUsd: costUsdOf(facts.cost),
    providerCostUsd: null,
    cacheHitPct: null,
  }
}

/** 又记了一笔花费:总额换成信号里那个(它是绝对值,重复到达也不会算重),请求数与那一桶各加一。 */
export function withCostUpdate(cost: CostSummary, update: CostUpdate): CostSummary {
  const bucket = cost.byPurpose[update.purpose] ?? { usd: 0, requests: 0 }
  return {
    usd: update.totalUsd,
    requests: cost.requests + 1,
    unpriced: cost.unpriced + (update.usd === null ? 1 : 0),
    byPurpose: { ...cost.byPurpose, [update.purpose]: { usd: bucket.usd + (update.usd ?? 0), requests: bucket.requests + 1 } },
  }
}

/** 信号载荷 → `CostUpdate`;形状不对就不认。 */
function costUpdateOf(payload: unknown): CostUpdate | null {
  const value = payload as Partial<CostUpdate> | null
  if (!value || typeof value.sessionId !== 'string' || typeof value.totalUsd !== 'number' || typeof value.purpose !== 'string') return null
  return {
    sessionId: value.sessionId,
    runId: typeof value.runId === 'string' ? value.runId : '',
    purpose: value.purpose,
    usd: typeof value.usd === 'number' ? value.usd : null,
    totalUsd: value.totalUsd,
  }
}

/** 账本里哪些记录意味着「读数变了」。窄名单:每多一条都是一次多余的往返。 */
const REFRESH_ON = new Set(['run/end', 'session/compacted'])

/** 这一侧没有配额:恒等的空答案(卡上不画那几行)。 */
const NO_QUOTA: { key: string; facts: QuotaFacts | null } = { key: '', facts: null }

/* ── 实现 ──────────────────────────────────────────────────────────────── */

export class NextMeterBackend implements MeterBackend {
  readonly #deps: NextMeterDeps
  /** 一条会话一格读数事实。 */
  readonly facts: QueryFamily<NextMeterFacts>
  readonly reads: MeterReads
  /** 整台一条推送订阅的退订;没订 = undefined。 */
  #offs: Array<() => void> | undefined

  constructor(deps: NextMeterDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.facts = createQueryFamily<NextMeterFacts>('meter.next.facts', async (ctx) => {
      const sessionId = ctx.key
      const [budget, cost] = await Promise.all([
        deps.session().then((api) => api.queries.budget({ sessionId })).catch(() => null),
        deps.cost().then((api) => api.queries.session({ sessionId })).catch(() => null),
      ])
      return { sessionId, budget, cost }
    })
    this.reads = nextMeterReads(this)
  }

  async watch(sessionId: string, isWatching: (sessionId: string) => boolean): Promise<void> {
    // 先订上再拉:拉的那一刻起的 run/end 与 cost.updated 不能漏。整台一条,订过不再订。
    this.#offs ??= this.#listen()
    // 让首屏那一页先走:读数是缺席态起步的东西,晚一拍没人看得出来。
    await whenFirstScreen(sessionId)
    if (!isWatching(sessionId)) return
    await this.facts.get(sessionId).ensure()
  }

  unwatchAll(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
  }

  async refetch(sessionId: string): Promise<void> {
    await this.facts.get(sessionId).refetch()
  }

  reset(): void {
    this.unwatchAll()
    this.facts.reset()
  }

  /** 这条会话问过没有(推送只认问过的格,不为没人问过的会话建格)。 */
  #known(sessionId: string): boolean {
    return this.facts.keys().includes(sessionId)
  }

  #listen(): Array<() => void> {
    const stream = this.#deps.stream()
    return [
      stream.onRecord((sessionId, record) => {
        if (REFRESH_ON.has(record.type)) this.facts.invalidate(sessionId)
      }),
      stream.onSignal('cost.updated', (payload) => {
        const update = costUpdateOf(payload)
        if (!update || !this.#known(update.sessionId)) return
        const query = this.facts.get(update.sessionId)
        const held = query.get().data
        if (held?.cost) query.patch({ ...held, cost: withCostUpdate(held.cost, update) })
        else query.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (!first) this.facts.invalidate()
      }),
    ]
  }
}

/** 组件侧的读法(hook 写在对象里,理由见 `../models-backend.ts` 文件头)。 */
function nextMeterReads(backend: NextMeterBackend): MeterReads {
  return {
    useView: (sessionId, windowTokens) => {
      const facts = useQuery(backend.facts.get(sessionId)).data ?? null
      return useMemo(() => nextMeterViewOf(facts, windowTokens), [facts, windowTokens])
    },
    useQuotaFacts: () => NO_QUOTA,
  }
}
