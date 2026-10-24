import { useEffect, useMemo } from 'react'
import type { SessionTokenUsageReadout } from '@shared/ipc/sessions'
import type { GetSessionUsageResponse } from '@shared/ipc/usage'
import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import { createQueryFamily, useQuery } from './kernel'
import { chatPort, type ChatPort } from './chat-port'
import { isLegacyClientRefusedOnNext } from '../platform/connection'
import { meterPort } from './meter-port'
import { whenFirstScreen } from './first-screen'
import { useCurrentModelSelection } from './models-source'
import type { GetUsageSummaryResponse } from '@shared/ipc/usage'
import type { ProviderQuotaPushPayload } from '@shared/contracts/quota'
import { useCurrentSpaceId } from '../workspace/current'
import { EMPTY_VIEW } from './meter-backend'
import type { MeterBackend, MeterReads, MeterView, QuotaFacts } from './meter-backend'

/**
 * **旧后端那一套读数实现**(S4-b 笔 8 从 `meter-source.ts` 原样搬来;冻结,只修 bug)。接缝是
 * `meter-backend.ts` 的 `MeterBackend`,由 `data/backends.ts` 挑。下面这段文件头是搬家前 `meter-source.ts`
 * 的原文 —— 它说的「这条线」今天分在两处:取数、推送判据与配额在这里;「谁在看哪一条」那张引用账与
 * 窗口那一格的合流留在 `meter-source.ts`。
 *
 * 读数的**真数据源**(D2 波一):context 环与它悬停出来的四行明细,数从这里来。
 *
 * ── 一条铁律,四行都归它管 ──────────────────────────────────────────────
 * **只画真拿得到的数**(Vue 壳 `InputBox.vue:928-934` 的同一条裁定)。
 * 拿不到的那一格是**缺席**,不是 0 也不是「—」编出来的默认值:
 *  - 窗口不知道 → 环画成缺席态(见 `transitions.percent` 的 null 分支);
 *  - 缓存分母为 0(这一轮一次缓存都没读过)→ 整行不画;
 *  - 厂商没报价 → 那一行不出现(报了才多一行,永不替换本地估算);
 *  - 没有会话(首开草稿态)→ 四行全缺席,一个数都不编。
 * 「省了多少钱」这一格在**整仓没有产地**(勘察第 40 条),所以它连同 i18n 里
 * 那半句话一起被删掉了 —— 编一个省钱数字是这张卡上最贵的一句谎。
 *
 * ── 两个产地,一次往返各拿一半 ──────────────────────────────────────────
 *  - `usage.getSession` → tokens ↑↓ 与三种成本;
 *  - `sessions.getTokenUsage` → contextSize / lastInputTokens。
 * 第三个数(模型窗口)在 provider 目录里,归 models-source ——
 * 这里只在拼视图时问它一句(`contextWindowOf`)。
 *
 * ── 刷新时机(三处,不多不少) ──────────────────────────────────────────
 *  1. 会话切换:`open(sessionId)` 拉一次;
 *  2. 账本说这一轮完了(`run/end`)或压缩过了(`session/compacted`):再拉;
 *  3. 悬停开卡:再拉一次(Vue 壳 `InputBox.vue:865-898` 的判例 —— 卡打开的
 *     那一眼要是最新的)。
 * **不订 stream 分片**:读数是每轮结账一次的东西,跟着 delta 走等于每秒几十次
 * 无谓往返。事件订阅是**自己一条**(`chatPort().onSessionEvent` 支持多订阅者),
 * 不去 chat-source 里搭车 —— 折叠器不该长出第二个职责。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * 状态先行:三张表(09-01 用户令,施工纪律第一条)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ── ① 生命周期 ──────────────────────────────────────────────────────────
 * 这不是一个组件,是一条**模块级的活线**,所以「宿主」这一栏答的是「谁在看」。
 *
 *  · 挂载    —— 模块被 import 的那一刻只建了一族空 query,**零往返、零订阅**;
 *  · 首载    —— `open(sessionId)`:等传输面 ready → 订上 `onSessionEvent` →
 *                **让首屏那一页先走**(`whenFirstScreen`,工单 6 ①)→ `ensure()`
 *                拉一次。先订后拉,不是随手排的:拉的那一刻起的 `run/end` 不能漏
 *                (与 chat-source 同一条理由);而让路让的是**那一发请求**不是那条
 *                订阅 —— 读数是缺席态起步的东西,晚一拍没人看得出来,插在首屏
 *                前面却要花掉它几百毫秒(判据在 `data/first-screen.ts` 头上);
 *  · 换宿主  —— 换会话就是这条线唯一的一次「换宿主」:`open(next)` 退掉旧订阅、
 *                订上新的、`ensure()` 新那一格。**旧那一格的数留在它自己的格里**
 *                (键控),既不会串到新会话头上,回去时也还在;
 *  · 草稿态  —— `open(null)`:退订、不拉、不发一发请求。屏幕上是缺席态;
 *  · 卸载    —— `reset()`:退订 + 全族归零。HMR dispose 复用的就是它
 *                (模块级副作用必须配 dispose —— 那条法的起因是 chat-source 那一案)。
 *
 * ── ② UI 生命状态(屏幕上看得见的那几档)────────────────────────────────
 *  · empty    —— 没有会话 / 两口都没答上话 → `present:false` → 环画点线、
 *                卡上一行「还没有读数」。**一个数都不编**;
 *  · loading  —— 只有**首载**算(`phase === 'initial'` 且 `inflight`)。重拉期间
 *                旧读数**留在屏上**(律②),环不会闪回缺席态;
 *  · ready    —— 有过一次答案就永远是它,重拉不退回去;
 *  · error    —— **这条线没有 error 档**,而且是刻意的:两口各自 `.catch(() => null)`,
 *                一半失败落成那一格的「不知道」(缺席态),整发永不 reject。
 *                这与 kernel 的「错误与旧数据并存」是**两种观点**:kernel 那条说的是
 *                「拉不到时把上一份留在屏上,并把原话并陈」,而这里说的是
 *                「读数天生是两半,一半拿到了就该画一半」。取现状不改口径 ——
 *                改成抛出会让「账本挂了」把 context 那一格也一起抹成不知道,
 *                那正是这个文件从第一天起就在防的事(见下面 fetcher 里那句);
 *  · 超量     —— 不适用:这条线的答案是**六个标量**,没有可以变长的表。
 *
 * ── ③ UI 交互状态 ───────────────────────────────────────────────────────
 * 这一层**自己没有控件**,交互态归它的两个消费者:
 *  · rest/hover/focus —— `ContextRing`(悬停 / 聚焦开卡,同一对入口);
 *  · pending          —— 刻意**不画**:读数的重拉是后台对账,给环加一圈转圈
 *                        正是律②要防的那种「刷新了就闪一下」;
 *  · disabled         —— 无。没有会话时环画缺席态,但仍可悬停(卡上说实话)。
 * ══════════════════════════════════════════════════════════════════════════
 */

/** 一条会话此刻的读数事实。两半各自可缺席 —— 一半失败不该把另一半也抹掉。 */
export interface MeterFacts {
  sessionId: string
  tokens: SessionTokenUsageReadout | null
  usage: GetSessionUsageResponse | null
}

/* ── 纯判据 ────────────────────────────────────────────────────────────── */

/** 非有限数 / 负数一律读作缺席。**0 是真值** —— 一条没跑过的会话就该说 0。 */
function readCount(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

/**
 * 这一轮送进去多少 token。产地是两格里**大的那个**:
 * `max(contextSize, lastInputTokens)` —— 与 core 自己的口径逐字相同
 * (`packages/backend/agent-loop/agent-loop-context-usage.ts` 的 `providerInputTokens`)。
 * 压缩刚发生时 contextSize 已经落回来了而 lastInputTokens 还是压缩前的那次,
 * 取大的那个才是「模型这一轮真的看见了多少」。
 */
export function contextUsedOf(tokens: SessionTokenUsageReadout | null): number | null {
  if (!tokens) return null
  const size = readCount(tokens.contextSize)
  const last = readCount(tokens.lastInputTokens)
  if (size === null) return last
  if (last === null) return size
  return Math.max(size, last)
}

/**
 * 缓存命中率 = 读缓存的 token / (读缓存 + 真送进去的输入)。
 * 分母为 0(这条会话一次都没读过缓存,也没送过输入)= null = **这一行不画**,
 * 而不是「命中率 0%」—— 那是两件事。
 */
export function cacheHitPctOf(usage: GetSessionUsageResponse | null): number | null {
  const read = readCount(usage?.usage?.cacheReadTokens)
  const input = readCount(usage?.usage?.inputTokens)
  const total = (read ?? 0) + (input ?? 0)
  if (read === null || total <= 0) return null
  return Math.round((read / total) * 100)
}

/** 金额:非有限数读作缺席;**0 是真值**(真的没花钱和不知道花没花是两件事)。 */
function readMoney(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return value
}

/**
 * 事实 → 屏幕形状。`windowTokens` 由调用方从 models-source 问来(那是它的产地)。
 * `facts` 为 null(没有会话 / 还没拉过)= 整张卡缺席。
 */
export function meterViewOf(facts: MeterFacts | null, windowTokens: number | null): MeterView {
  if (!facts) return EMPTY_VIEW
  const usage = facts.usage
  const view: MeterView = {
    present: facts.tokens !== null || usage !== null,
    contextUsed: contextUsedOf(facts.tokens),
    contextMax: windowTokens !== null && windowTokens > 0 ? windowTokens : null,
    tokensIn: readCount(usage?.usage?.inputTokens),
    tokensOut: readCount(usage?.usage?.outputTokens),
    costUsd: readMoney(usage?.apiCostUSD),
    // 厂商报价只在**报了且大于 0** 时出现(Vue 壳 InputBox.vue:973-976 的同一条)。
    providerCostUsd: (readMoney(usage?.providerCostUSD) ?? 0) > 0
      ? readMoney(usage?.providerCostUSD)
      : null,
    cacheHitPct: cacheHitPctOf(usage),
  }
  return view
}

/** 账本里哪些行意味着「读数变了」。窄名单:每多一条都是一次多余的往返。 */
const REFRESH_ON = new Set(['run/end', 'session/compacted'])

/**
 * 这条推送是不是「读数变了」的信号。两道判断缺一不可:
 * 外层必须是**账本活事件**(别的推送里的 `record` 不是账本行),
 * 里层的行类型必须在那份窄名单上。
 */
export function isMeterInvalidation(event: { type?: string; record?: unknown } | null): boolean {
  if (event?.type !== SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT) return false
  const type = (event.record as { type?: string } | null)?.type
  return typeof type === 'string' && REFRESH_ON.has(type)
}

/* ── 取数:一族 query,键 = sessionId ────────────────────────────────────── */

/**
 * 读数的取数口。**键就是会话 id** —— 从前那套「竞速令牌 + `facts.sessionId ===
 * sessionId` 陈值门」两件事,在键控缓存里是同一件事的两个说法:一发回得再晚,
 * 它也只落进自己那一格,谁也串不到谁头上。两件手写的东西因此一起退役。
 *
 * 一条判据留在这里,因为它是**这一口的事实**,不是 kernel 的:
 * **两口各兜各的,整发永不 reject**。计费账本挂了不该把 context 那一格也变成
 * 不知道 —— 所以两个 `.catch(() => null)` 各兜各的,合出来的 facts 里
 * 「这一半没答上话」被表达成那一格是 null(缺席态),而不是整格失败。
 *
 * 这与 kernel 手册里「错误与旧数据并存」**是两种观点**,取现状不改口径:
 * kernel 那条答的是「拉不到的时候屏幕上留什么」,这里答的是「一发里有两半、
 * 其中一半拿到了算不算数」。抛出去会让整发进 error 档、两半一起退回上一份,
 * 那正是这个文件第一天就在防的事(既有用例「一半失败不该把另一半也抹掉」
 * 钉的就是它)。
 */
export const meterQuery = createQueryFamily<MeterFacts>('meter.facts', async (ctx) => {
  const port = await meterPort()
  const [usage, tokens] = await Promise.all([
    port.getSessionUsage(ctx.key).catch(() => null),
    port
      .getTokenUsage(ctx.key)
      .then((response) => (response.success ? (response.usage ?? null) : null))
      .catch(() => null),
  ])
  return { sessionId: ctx.key, tokens, usage }
})

/* ── 配额与余额(批 5 §8.4):一族 query,键 = (空间, provider);事实的形状 `QuotaFacts` 在 `meter-backend.ts` ── */

export function quotaQueryKey(spaceId: string, providerId: string): string {
  return `${spaceId}\u0000${providerId}`
}

function splitQuotaKey(key: string): { spaceId: string; providerId: string } {
  const at = key.indexOf('\u0000')
  return at < 0 ? { spaceId: '', providerId: key } : { spaceId: key.slice(0, at), providerId: key.slice(at + 1) }
}

/**
 * 本月桶里这一家的本地估算(USD)。挑「此刻落在哪一段」的那个桶;这一家本月没有记录 =
 * 真的一分没花(0,不是不知道);账本压根没有这个月的桶 = null。
 */
export function monthlyProviderCostOf(
  summary: GetUsageSummaryResponse | null,
  providerId: string,
  now: number = Date.now(),
): number | null {
  const buckets = summary?.buckets ?? []
  const bucket = buckets.find((b) => b.startTs <= now && now < b.endTs) ?? buckets[buckets.length - 1]
  if (!bucket) return null
  const entry = bucket.byProvider.find((row) => row.key === providerId)
  const cost = entry?.apiCostUSD ?? 0
  return Number.isFinite(cost) && cost >= 0 ? cost : null
}

export const quotaQuery = createQueryFamily<QuotaFacts>('meter.quota', async (ctx) => {
  const { spaceId, providerId } = splitQuotaKey(ctx.key)
  const port = await meterPort()
  const { quota, credentialId } = await port.getQuota({
    providerId,
    ...(spaceId ? { spaceId } : {}),
    ...(ctx.force ? { force: true } : {}),
  })
  const localMonthUsd = quota.kind === 'unsupported'
    ? await port.getMonthlyUsage().then((summary) => monthlyProviderCostOf(summary, providerId)).catch(() => null)
    : null
  return { providerId, quota, ...(credentialId ? { credentialId } : {}), localMonthUsd }
})

/**
 * 推送 → 就地换数。**只认问过的那几格**,并且凭证对得上才换:同一家两把钥匙,推来的是
 * 别的那一把的余额,就不是这张卡要画的数。429 那一种不换(静默,拍点 5)。
 */
export function applyQuotaPush(push: ProviderQuotaPushPayload): void {
  if (push.quota.kind === 'error' && push.quota.reason === 'rate-limited') return
  for (const key of quotaQuery.keys()) {
    if (splitQuotaKey(key).providerId !== push.providerId) continue
    const query = quotaQuery.get(key)
    const data = query.get().data
    if (!data || (data.credentialId ?? '') !== (push.credentialId ?? '')) continue
    query.patch({ ...data, quota: push.quota })
  }
}

/* ── 推送:整台一条账本订阅 + 一条配额推送 ──────────────────────────────── */

/** 那条账本订阅。整台一条 —— 处理函数按事件自己说的会话标脏,与谁开着无关。 */
let unsubscribe: (() => void) | undefined
/** `provider:quota` 那条推送订阅。与账本那条同开同关。 */
let unsubscribeQuota: (() => void) | undefined

/**
 * 账本推送 → 标脏那一格。
 *
 * **按事件自己说的那条会话标脏,不按「当前开着哪一条」筛**。这不是放宽,
 * 是把两件事各归各位:
 *  · 那一格**有人在看**(环与卡都订着当前这条)→ `invalidate()` 后台补拉、
 *    **不清屏**,与从前「收到 run/end 就 refresh」逐字同效;
 *  · 那一格**没人看**(别人家的会话)→ 只留一个脏标记,**一发请求都不发**,
 *    与从前「别人家的事件不理会」在往返次数上逐字相同。
 *
 * 多出来的那一点是:回到那条会话时 `ensure()` 会因为脏而重拉。这一格是
 * 键控缓存**必须**补上的:不补的话,在 s2 期间 s1 又跑完一轮,回到 s1 会
 * 拿一份陈的读数画在环上,直到下一次悬停才纠正 —— 从前那套每次换会话都
 * 清空重拉,没有这个洞。所以这不是加功能,是把迁移会带出来的洞堵上。
 */
function onEvent(envelope: SessionEventEnvelope): void {
  // 账本活事件骑在 session:event 上;别的推送(流分片、状态)这里一概不看。
  if (!isMeterInvalidation(envelope.event as { type?: string; record?: unknown })) return
  if (!envelope.sessionId) return
  meterQuery.get(envelope.sessionId).invalidate()
}

/**
 * 一块面板挂上来之后的那一程(搬家前是 store 的 `open` 在记完引用之后的身体):等传输面 ready → 订上 →
 * 让首屏先走 → `ensure()`。
 */
async function watch(next: string, isWatching: (sessionId: string) => boolean): Promise<void> {
  let port: ChatPort
  try {
    port = await chatPort()
    await port.ready()
  } catch (error) {
    /*
     * 新后端下旧端口当场拒那一句固定的话(S4-b 笔 2;读数接新后端是笔 8 的 `MeterBackend`):
     * 读数留在缺席态(环画点线、卡上「还没有读数」),不让一次已知的拒绝变成一条「崩溃」通知 ——
     * 输入框每挂一次就会来一条。别的失败照旧抛,与从前同效。
     */
    if (isLegacyClientRefusedOnNext(error)) return
    throw error
  }
  // 等 ready 的这一段里那块面板下场了:这一发作废(没人看的格子不发请求)。
  if (!isWatching(next)) return
  // 先订上再拉:拉的那一刻起的 run/end 不能漏(与 chat-source 同一条理由)。
  // **整台一条**,已经订着就不再订(同一条会话的第二块面板、别的会话都一样)。
  if (!unsubscribe) unsubscribe = port.onSessionEvent(onEvent)
  if (!unsubscribeQuota) {
    const quotaPort = await meterPort()
    // 等端口的这一拍里别的面板可能已经订上了 —— 再判一次,整台只要一条。
    if (!unsubscribeQuota) unsubscribeQuota = quotaPort.onQuotaPush(applyQuotaPush)
  }
  /*
   * **让首屏那一页先走**(工单 6 ①,判据在 `data/first-screen.ts` 头上)。
   *
   * 读数是**缺席态起步**的东西:环画点线、卡上一句「还没有读数」,晚一拍
   * 出现在屏幕上没有任何人看得出来。而它这两口(`usage.getSession` +
   * `sessions.getTokenUsage`)与首屏那一页抢的是**同一根线程** —— core 单线程,
   * 挤在前面就是把 55ms 的第一屏推到几百毫秒后。
   *
   * 订阅**不**让路:订上是免费的,而且「拉之前先订」那条纪律一格不能动 ——
   * 让路让的是那一发请求,不是那条线。
   */
  await whenFirstScreen(next)
  // 让路的这一段里那块面板下场了:这一发作废(与上面 `ready` 那一段同一条判据)。
  if (!isWatching(next)) return
  /*
   * **每一次挂载都 `ensure()`**,哪怕这条会话已经有别的面板在看。
   * `ensure` 是「确保问过」不是「再问一次」:没拉过 / 被标过脏才发请求,
   * 否则是恒等 —— 所以「同一条会话开第二块面板」与「回到一条待过的会话」
   * 在往返次数上都与从前逐字相同。
   */
  await meterQuery.get(next).ensure()
}

/** 整台一份都不剩了:退订(搬家前是 store 的 `close` 末尾那几句)。 */
function unwatchAll(): void {
  unsubscribe?.()
  unsubscribe = undefined
  unsubscribeQuota?.()
  unsubscribeQuota = undefined
}

/** 悬停开卡那一眼要是最新的 —— 所以是 refetch(force),不是 ensure。 */
async function refetch(sessionId: string): Promise<void> {
  await meterQuery.get(sessionId).refetch()
}

/** 退订 + 两族归零(引用账归 `meter-source.ts` 的 reset)。 */
function reset(): void {
  unwatchAll()
  meterQuery.reset()
  quotaQuery.reset()
}

/* ── 组件侧 ────────────────────────────────────────────────────────────── */

/**
 * 屏幕上的六格(窗口那一格由调用方递进来,见 `meter-source.useMeterView`)。
 *
 * **陈值门已经退役**:从前这里有一句 `facts.sessionId === sessionId ? facts : null`
 * ——「手上这份读数不属于当前会话时当没有」。迁到键控 query 之后,这条判据成了
 * 缓存的形状本身:`meterQuery.get(sessionId)` 交出来的**只可能是**那一条会话的
 * 那一格,一句手写的门只会变成第二份真相。
 *
 * 没有会话(空串)时也照样取一格 —— hook 不能有条件地调。那一格永远没人
 * `ensure()` / `refetch()`,所以它恒是空的:`data` 为 undefined → 整份缺席态。
 *
 * **`sessionId` 由调用方递进来**(W5-c-3):从前它读的是这条线那一格「开着哪一条」
 * ——路线 A 之后那格是一张引用账,说不出「哪一条」;而问这句话的是某一块输入
 * 面板,它自己知道自己是谁的(`composer/session-context`)。
 */
function useView(sessionId: string, windowTokens: number | null): MeterView {
  const facts = useQuery(meterQuery.get(sessionId)).data ?? null
  return useMemo(() => meterViewOf(facts, windowTokens), [facts, windowTokens])
}

/**
 * 这块面板那一家此刻的配额事实(批 5 §8.4)。键 = (当前空间, 这条会话选的 provider);
 * 没选 provider(草稿态)= 空键,那一格永远没人 `ensure()`,恒为 null。
 *
 * 挂上时 `ensure()` 一次,**让首屏先走**(与读数同一条纪律,判据在 `first-screen.ts`)。
 */
export function useQuotaFacts(sessionId: string): { key: string; facts: QuotaFacts | null } {
  const selection = useCurrentModelSelection(sessionId)
  const spaceId = useCurrentSpaceId()
  const key = selection?.provider ? quotaQueryKey(spaceId, selection.provider) : ''
  const facts = useQuery(quotaQuery.get(key)).data ?? null
  useEffect(() => {
    if (!key) return
    let live = true
    void whenFirstScreen(sessionId).then(() => {
      if (live) return quotaQuery.get(key).ensure()
      return undefined
    })
    return () => {
      live = false
    }
  }, [key, sessionId])
  return { key, facts: key ? facts : null }
}

const reads: MeterReads = { useView, useQuotaFacts }

export const legacyMeterBackend: MeterBackend = { watch, unwatchAll, refetch, reset, reads }

/**
 * **HMR 退役**(壳 CLAUDE.md 施工纪律):这只文件的模块级副作用是两条订阅与两族 query(每一格自带监听表)。
 * 退役复用 `reset()`,不写第二套;生产构建里整段被 tree-shake 掉。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    reset()
  })
}
