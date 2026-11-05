import { useEffect } from 'react'
import type { RefObject } from 'react'

/**
 * roving tabindex(A11y 线 · A1 地基件之二)。立法见
 * `docs/design/react-shell-a11y-2026-08.md` 的第一律「键盘可达」。
 *
 * 规矩一句话:**一组控件在 Tab 序里只占一个位子,组内用方向键走**。
 * 菜单十项、tab 条八页、分段器三段 —— 如果每一项都进 Tab 序,用户按 Tab
 * 要按二十下才走得出这一行。APG 对 menu / tablist / radiogroup 三种模式
 * 给的都是同一句:容器进 Tab 序,组内方向键。
 *
 * 实现分两半,好让判据本身能被单测钉住:
 *  · `nextRovingIndex` 是**纯函数** —— 按键 + 当前位 + 总数 + 轴向 → 新位;
 *  · `useRoving` 是它的 DOM 外衣 —— 同步 tabIndex、听 keydown、移焦点。
 *
 * ── 谁是「当前项」 ──────────────────────────────────────────────────────
 * 每次渲染后重新判,优先级三档:
 *  ① 焦点正落在组内某一项上 → 就是它(方向键走完之后靠这一档保持住);
 *  ② 有项声明 `aria-selected="true"` / `aria-checked="true"` → 就是它
 *     (Tabs / Segmented / 单选菜单:Tab 进来该落在选中的那一项上);
 *  ③ 都没有 → 第一项(菜单这类无选中态的)。
 * ──────────────────────────────────────────────────────────────────────
 *
 * ── 它**不**做什么 ──────────────────────────────────────────────────────
 *  · 不替谁做选中:方向键只移**焦点**。「移到就选中」(APG 的自动激活)是
 *    组件自己的语义,要的话在自己的 onFocus 里做 —— 本批一个组件都没这么改,
 *    交互语义守恒。
 *  · 不管 Enter / Space:那两下由原生 `<button>` 白送(项一律是真按钮)。
 *  · 不管 Esc:那是响应链的事(`<FocusScope onEscape>`),关不关是浮层自己的语义。
 * ──────────────────────────────────────────────────────────────────────
 */

/** 方向轴。菜单是纵,tab 条 / 分段器是横,网格状的用 both。 */
export type RovingAxis = 'horizontal' | 'vertical' | 'both'

/** 组内项的默认判据。组件在项上贴 `data-roving-item` 即入组。 */
export const ROVING_ITEM_SELECTOR = '[data-roving-item]'

/**
 * 纯判据:这一下按键把「当前位」挪到哪。
 *
 * 返回 `null` = 这个键不归 roving 管(调用方不要 preventDefault,让它照常冒泡 ——
 * 吞掉不认识的键是「键盘可达」最常见的反面教材)。
 */
export function nextRovingIndex(
  key: string,
  current: number,
  count: number,
  axis: RovingAxis = 'vertical',
  loop = true,
): number | null {
  if (count <= 0) return null
  const step = (delta: number): number => {
    const next = current + delta
    if (next < 0) return loop ? count - 1 : 0
    if (next >= count) return loop ? 0 : count - 1
    return next
  }
  const horizontal = axis === 'horizontal' || axis === 'both'
  const vertical = axis === 'vertical' || axis === 'both'
  switch (key) {
    case 'ArrowRight':
      return horizontal ? step(1) : null
    case 'ArrowLeft':
      return horizontal ? step(-1) : null
    case 'ArrowDown':
      return vertical ? step(1) : null
    case 'ArrowUp':
      return vertical ? step(-1) : null
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

/**
 * **把键盘交进这一组**(A6 补口)。
 *
 * 起因是菜单族的头部槽:一格输入框长在 roving 组**外面**(它不是一项,也不该
 * 进方向键的循环),而 ↓ / ↑ 那一下的意思仍然是「别管我了,走列表」。容器上的
 * 那条 keydown 监听够不着它 —— 事件根本不经过那个容器。
 *
 * 它与 `useRoving` 内部那几行**是同一件事**(同一份 `itemsOf` 判据、同一句
 * tabIndex 重排、同一句 `.focus()`),所以它住在这只文件里而不是各消费方自己
 * 写一份:`.focus()` 的允许区只有三只文件(不变量 I3),而这一下是**作用域
 * 内部**的移动(菜单的头部与菜单的项在同一格 `menu` 作用域里),与方向键走项
 * 逐字同一条理由。
 *
 * 答 `false` = 这一组此刻一项都没有(全禁灰 / 被筛空),调用方据此**不要**
 * `preventDefault` —— 吞掉一个什么都没做的键是「键盘可达」的反面。
 */
export function focusRovingEdge(
  container: HTMLElement | null,
  edge: 'first' | 'last',
  itemSelector: string = ROVING_ITEM_SELECTOR,
): boolean {
  if (!container) return false
  const items = itemsOf(container, itemSelector)
  if (items.length === 0) return false
  const next = edge === 'first' ? 0 : items.length - 1
  items.forEach((el, i) => {
    el.tabIndex = i === next ? 0 : -1
  })
  items[next].focus()
  return true
}

export interface RovingOptions {
  axis?: RovingAxis
  loop?: boolean
  /** 组内项的选择器。默认 `[data-roving-item]`。 */
  itemSelector?: string
  /** false 时这个 hook 什么都不做(浮层没开的时候不该抢键)。 */
  active?: boolean
}

function itemsOf(container: HTMLElement, selector: string): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true',
  )
}

function writeTabIndexIfChanged(el: HTMLElement, value: 0 | -1): void {
  if (el.getAttribute('tabindex') !== String(value)) el.tabIndex = value
}

function currentIndexOf(items: HTMLElement[]): number {
  const active = typeof document === 'undefined' ? null : document.activeElement
  const focused = items.findIndex((el) => el === active)
  if (focused >= 0) return focused
  const selected = items.findIndex(
    (el) => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true',
  )
  return selected >= 0 ? selected : 0
}

/**
 * `useRoving(ref, { axis })` —— 把 ref 指的容器变成一个 roving 组。
 *
 * 每次渲染后同步一遍 tabIndex(项的增减、选中态的变化都要跟上),
 * 并在容器上听 keydown。没有依赖数组是刻意的:这一趟是几次 querySelectorAll +
 * 几次属性写,比起判「要不要重跑」的那套簿记便宜得多。
 */
export function useRoving(ref: RefObject<HTMLElement | null>, options: RovingOptions = {}): void {
  const { axis = 'vertical', loop = true, itemSelector = ROVING_ITEM_SELECTOR, active = true } = options

  useEffect(() => {
    const container = ref.current
    if (!container || !active) return
    const items = itemsOf(container, itemSelector)
    const current = currentIndexOf(items)
    items.forEach((el, i) => {
      writeTabIndexIfChanged(el, i === current ? 0 : -1)
    })

    const onKeyDown = (e: KeyboardEvent) => {
      const list = itemsOf(container, itemSelector)
      if (list.length === 0) return
      const here = currentIndexOf(list)
      const stepped = nextRovingIndex(e.key, here, list.length, axis, loop)
      if (stepped === null) return
      /*
       * 焦点还停在容器身上(浮层刚开出来那一刻就是这个状态):第一下方向键
       * 落到**当前项本身**,不是从它再往前走一步。不这么判的话,菜单一开、
       * 按一下 ↓,焦点直接跳过首项落到第二项 —— 首项永远要绕一圈才到得了。
       * Home / End 不吃这条豁免:它们说的是「到端点」,与从哪儿出发无关。
       */
      const insideList = list.some((el) => el === document.activeElement)
      const isEndpointKey = e.key === 'Home' || e.key === 'End'
      const next = !insideList && !isEndpointKey ? here : stepped
      e.preventDefault()
      list.forEach((el, i) => {
        el.tabIndex = i === next ? 0 : -1
      })
      list[next].focus()
    }

    /*
     * 全仓唯一一条不住在 `src/focus/` 的 keydown 监听,而它**不是**响应链要
     * 收编的那一类。三条判据:
     *  ① 它挂在**容器**上,不是 window / document —— I2 的原文管的是后者
     *    (「`window|document.addEventListener('keydown')` 只出现在 `src/focus/`」);
     *  ② 它接的全是**结构键**(方向键 / Home / End),而结构键**一格都不进**
     *    局部键表(设计 §4.3 的封闭裁定:「方向键归 roving / list-selection ——
     *    作用域内部」),所以它与树争不起来;
     *  ③ 它只在自己那一格作用域**内部**移动焦点(同一张菜单 / 同一条 tab 条的
     *    项之间),从不跨作用域 —— 与 I3 放行这只文件的 `.focus()` 是同一条理由。
     * R0→R2 期间这条豁免是写死在 ui-consume-check 那只函数里的一个分支;R3 收硬闸
     * 时挪到这里,好让规则的允许区只剩「`src/focus/`」一句话,例外各自当场说理由。
     */
    /* ui-consume-allow: keydown-outside-focus — 容器级、只接结构键、只在作用域内部移动焦点(三条判据见上) */
    container.addEventListener('keydown', onKeyDown)
    return () => container.removeEventListener('keydown', onKeyDown)
  })
}
