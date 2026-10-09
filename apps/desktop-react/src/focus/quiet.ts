/**
 * **文本载体的环只给键盘:`data-focus-quiet`**
 * (2026-10-09,用户:「窗口聚焦不要样式」→「点击输入框」也不要)。
 *
 * ── 病历 ─────────────────────────────────────────────────────────────────
 * 输入面板是应用的缺省第一响应者(响应链规则 1;I1 又保证焦点永远不落在 body 上)。
 * 文本载体的环从前按 `:focus` 亮(09-13 的判词:鼠标点进输入框必须亮),而 Chromium
 * 只在**页面有焦点**时让 `:focus` 匹配 —— 于是窗口一活跃输入面板就亮出强调色边线 +
 * 2px 环,切走就灭,用户一个字没打。改成「人碰过才亮」之后用户点进 composer 仍看到
 * 那一圈,再报:点击也不要。
 *
 * ── 判词 ─────────────────────────────────────────────────────────────────
 * 文本载体的环从此与别的控件**同一条规矩**:只在键盘会话里亮(08-28 判例「焦点环只在
 * 键盘会话亮」)。鼠标点进去、树送进去、页面失焦前就停在那里 —— 都不画;插入符就是
 * 「我打的字进哪」的指示(WCAG 2.4.7 认 caret 这个形)。只有**键盘从别的元素走进来**
 * (Tab / Shift+Tab)才画:那是键盘用户唯一看得见焦点的办法。打字不画:打字的人正盯着
 * 插入符。
 *
 * 载体上一格自述 `data-focus-quiet`,`global.css` 那条 text 规则对它不画:
 *   · **标上**:树送焦点落到载体里的文本控件上(`target.ts` 那唯一一口 `focusElement`);
 *     指针落进载体(含它里面已经聚焦的控件);页面失焦时焦点就在载体里。
 *   · **摘掉**:`focusin` 带 `relatedTarget`、不在程序性计数里、也不是紧跟着指针按下的
 *     那一发 —— 即键盘走进来。
 *   · **不动**:页面重新拿到焦点时 Chromium 补发的 `focusin`(`relatedTarget` 为 null)。
 *
 * 这只模块只交纯函数与判据;挂点在注册表那几只已有的监听上(pointerdown / focusin /
 * window blur),判据一处、挂点各归各。「程序性」这格事实由 `target.ts` 在 `.focus()`
 * 前后计数;「指针到达」由注册表记 pointerdown 的时刻 —— 浏览器在 mousedown 的缺省动作里
 * 才搬焦点,`focusin` 到的时候 pointerdown 的监听早跑完了,靠的是时间窗不是调用栈。
 */

export const FOCUS_QUIET_ATTR = 'data-focus-quiet'

const TEXT_CARRIER = '[data-focus-ring="text"]'
const TEXT_CONTROL = 'input, textarea, [contenteditable]'

/**
 * 模块作用域唯一的量,而且是**瞬态**:只在 `withProgrammaticFocus` 的同步段里非零,
 * 每次调用结束归零。没有监听、没有定时器、没有订阅,所以不配 HMR dispose
 * (仓规那条法问的是「寿命是不是这个模块实例」—— 它的寿命是一次同步调用)。
 */
let programmaticDepth = 0

/** `target.ts` 在 `.focus()` 前后包一层:里面发的 `focusin` 是树送来的。 */
export function withProgrammaticFocus<T>(run: () => T): T {
  programmaticDepth += 1
  try {
    return run()
  } finally {
    programmaticDepth -= 1
  }
}

export function isProgrammaticFocus(): boolean {
  return programmaticDepth > 0
}

/**
 * 紧跟着指针按下的那一发 `focusin` 是鼠标到达,不是键盘到达。pointerdown 与它之间隔的是
 * mousedown 的缺省动作(同一个任务里),人不可能在 100ms 内按下之后再用 Tab 走进来。
 */
export const POINTER_ARRIVAL_MS = 100

export function isPointerArrival(lastPointerDownAt: number, now: number): boolean {
  return now - lastPointerDownAt < POINTER_ARRIVAL_MS
}

/** `el` 是文本载体里那个能打字的东西时答它的载体;否则 null。 */
export function textCarrierOf(el: unknown): HTMLElement | null {
  if (!(el instanceof Element) || !el.matches(TEXT_CONTROL)) return null
  return el.closest<HTMLElement>(TEXT_CARRIER)
}

/** 焦点不是键盘送到这里的(树送的 / 鼠标点的 / 页面失焦前就在):载体标 quiet。 */
export function quietFocus(el: unknown): void {
  textCarrierOf(el)?.setAttribute(FOCUS_QUIET_ATTR, '')
}

/** 键盘走进了这格载体:摘 quiet,环照旧画。 */
export function touchFocus(el: unknown): void {
  textCarrierOf(el)?.removeAttribute(FOCUS_QUIET_ATTR)
}
