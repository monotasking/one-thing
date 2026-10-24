import { create } from 'zustand'
import { chooseBackend } from './backends'
import type { MeterBackend, MeterView, QuotaFacts } from './meter-backend'
import { legacyMeterBackend } from './meter-backend-legacy'
import { NextMeterBackend } from './next/meter-next'
import { useCurrentModelSelection, useModelWindow } from './models-source'

/**
 * 读数的**真数据源**(D2 波一):context 环与它悬停出来的四行明细,数从这里来。
 *
 * ── S4-b 笔 8:新旧两套实现,只在 `backends.ts` 挑 ──────────────────────────
 * 正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2、§6 笔 8。读数从哪来、什么推送说明它旧了、配额
 * 那几行有没有,经接缝 `meter-backend.ts` 走:旧的在 `meter-backend-legacy.ts`(搬家前这只文件的取数那一半,
 * 连同它的长文件头 —— 一条铁律「只画真拿得到的数」、刷新时机、三张状态表都在那里),新的在
 * `next/meter-next.ts`(`session.budget` + `cost.session`,`cost.updated` 就地换数,不画配额)。
 *
 * 留在这里、两套共用的:「谁在看哪一条」那张引用账(下面 store 头上那一段),与窗口那一格的合流 ——
 * 窗口归 models 那一面(`useModelWindow`),读数不缓存它(缓存就会陈),每次现问一句。
 */

export type { MeterView, QuotaFacts } from './meter-backend'
export { EMPTY_VIEW } from './meter-backend'
/*
 * 旧实现的取数口、推送判据与配额:读数卡(悬停开卡时作废配额那一格)与用例还从这里拿。它们只属于旧后端那一侧,
 * S4-e 随 `meter-backend-legacy.ts` 一起删。
 */
export type { MeterFacts } from './meter-backend-legacy'
export {
  applyQuotaPush,
  cacheHitPctOf,
  contextUsedOf,
  isMeterInvalidation,
  meterQuery,
  meterViewOf,
  monthlyProviderCostOf,
  quotaQuery,
  quotaQueryKey,
} from './meter-backend-legacy'

/**
 * 这一侧用哪套实现(挑的判据只在 `backends.ts`)。两个工厂都是模块级常量 —— `chooseBackend` 按工厂的身份
 * 记住造出来的那一份(新实现用到时才造)。
 */
const legacyMeter = (): MeterBackend => legacyMeterBackend
const nextMeter = (): MeterBackend => new NextMeterBackend()
function meterBackend(): MeterBackend {
  return chooseBackend({ legacy: legacyMeter, next: nextMeter })
}

/* ── store:一张「谁在看哪一条」的引用账 + 一条订阅 ──────────────────────── */

/**
 * ── **一格「开着哪一条」→ 一张引用账**(W5-c-3,正本 `composer-in-leaf-2026-09.md`
 * §5)─────────────────────────────────────────────────────────────────────
 *
 * W5-c-3 之前这条线只有**一格** `sessionId`:全应用只有一块输入面板,「读数此刻
 * 开着哪一条」于是是一句说得清的话。路线 A 之后输入框是会话叶的器官 —— 两片叶
 * 并排就是两块面板,两块各 `open()` 自己那条,**后挂的那一块把前一块顶掉**,
 * 于是分屏下有一侧的圆环画的是另一条会话的用量。
 *
 * 病与治法与 W5-a(一条会话一台折叠器)、W5-c-2(一条会话一份面板状态)同型:
 * 取数那一半**早就按 sessionId 键好了**(两套实现的读数都是一族键 = sessionId 的 query),
 * 差的只是那格「谁开着」与那条订阅。所以这里换成一张**引用账**:
 *  · `open(id)` —— 一块面板挂上来:引用 +1、(第一份时)订上推送、`ensure()` 拉一次。
 *    **同一条会话的第二块面板不重复订**,而且照样 `ensure()`(它是「确保问过」,
 *    没脏就不发请求);
 *  · `close(id)` —— 那块面板下场:引用 -1;**整台上一份都不剩时**才退订;
 *  · `watching` —— 那张账的只读快照(用例与排障口)。
 *
 * 「这一发还算不算数」的判据也跟着换:从前是 `get().sessionId === next`
 * (「还开着的是不是我」),现在是 `isWatching(next)`(「还有没有人在看我这条」)
 * —— 两者在单块面板时逐字等价,多块面板时只有后者说得清。
 *
 * 那条推送订阅**整台只要一条**:处理函数按推送自己说的 `sessionId` 标脏,与谁开着无关。
 * 所以它由总引用数开合,不跟着某一条会话走(订与退订在实现里:`watch` / `unwatchAll`)。
 */
export interface MeterSourceState {
  /** 每条会话此刻有几块面板在看。**只读快照**(引用账的产地是下面两口)。 */
  watching: Readonly<Record<string, number>>

  /** 一块面板挂上来(null / 空串 = 那片叶还没绑会话):订上推送并拉一次。幂等。 */
  open: (sessionId: string | null) => Promise<void>
  /** 那块面板下场:引用 -1,归零时可能退订。 */
  close: (sessionId: string | null) => void
  /** 重新拉一次(悬停开卡用)。没有会话时是恒等。 */
  refresh: (sessionId: string) => Promise<void>
  /** 测试用:回到干净态并退订。 */
  reset: () => void
}

export const useMeterSource = create<MeterSourceState>()((set, get) => {
  /** 这条会话此刻还有没有人在看。**「这一发还算不算数」的唯一判据。** */
  const isWatching = (sessionId: string): boolean => (get().watching[sessionId] ?? 0) > 0

  return {
    watching: {},

    open: async (sessionId) => {
      const next = sessionId ?? ''
      /*
       * 引用先记上,**哪怕是空串那一格**:它是「那片叶还没绑会话」,一格真键
       * (与草稿表、面板状态表同一条口径)。记了才配得上 `close` 那一头。
       */
      set((s) => ({ watching: { ...s.watching, [next]: (s.watching[next] ?? 0) + 1 } }))
      if (!next) return
      // 订上(整台一条)→ 让首屏先走 → `ensure()`;等的那几拍里那块面板下场了,这一发作废。
      await meterBackend().watch(next, isWatching)
    },

    close: (sessionId) => {
      const at = sessionId ?? ''
      set((s) => {
        const left = (s.watching[at] ?? 0) - 1
        const watching = { ...s.watching }
        if (left > 0) watching[at] = left
        else delete watching[at]
        return { watching }
      })
      /*
       * **整台一份都不剩了才退订**:那条订阅是所有会话共用的一条,按某一条会话
       * 的引用归零去退,会把别的面板的推送一起掐掉。
       */
      if (Object.keys(get().watching).some((id) => id !== '')) return
      meterBackend().unwatchAll()
    },

    refresh: async (sessionId) => {
      if (!sessionId) return
      // 悬停开卡那一眼要是最新的 —— 所以是 refetch(force),不是 ensure。
      await meterBackend().refetch(sessionId)
    },

    reset: () => {
      meterBackend().reset()
      set({ watching: {} })
    },
  }
})

/**
 * **HMR 退役**(09-01 立法,起因是 chat-source 那一案:热更之后旧模块的模块级
 * 副作用没死,两个实例同时活着各自推屏)。
 *
 * 这个文件的模块级副作用是那张引用账;挑中的那一套实现的订阅与缓存由它自己的 `reset()` 收
 * (旧实现的那只文件另有自己的一段退役)。
 *
 * 退役**复用这个模块已有的那一口拆卸**(`reset()`),不写第二套。它自身幂等;
 * 生产构建里 `import.meta.hot` 是 undefined,整段被 tree-shake 掉。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useMeterSource.getState().reset()
  })
}

/* ── 组件侧 ────────────────────────────────────────────────────────────── */

/**
 * 屏幕上的六格 —— 环与明细卡共用这一个读法。
 *
 * 窗口那一格在这里才与 models-source 合流:读数不缓存窗口(缓存就会陈),
 * 每次现问一句目录。模型那一格也问**同一条会话** —— 环上那个百分比的分子分母必须出自一条会话。
 * 目录是一族键控 query,所以这里订的只有**当前这一家**那一格(`useModelWindow`)。
 *
 * **`sessionId` 由调用方递进来**(W5-c-3):问这句话的是某一块输入面板,它自己知道自己是谁的
 * (`composer/session-context`)。没有会话(空串)时整份缺席态。
 */
export function useMeterView(sessionId: string): MeterView {
  const selection = useCurrentModelSelection(sessionId)
  const windowTokens = useModelWindow(selection)
  return meterBackend().reads.useView(sessionId, windowTokens)
}

/**
 * 这块面板那一家此刻的配额事实(批 5 §8.4)。这一侧没有配额时恒 `{ key: '', facts: null }` ——
 * 卡上不画那几行,悬停开卡也不作废什么(新后端:额度以后按服务商加,U48 ④)。
 */
export function useQuotaFacts(sessionId: string): { key: string; facts: QuotaFacts | null } {
  return meterBackend().reads.useQuotaFacts(sessionId)
}
