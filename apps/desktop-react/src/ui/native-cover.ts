/**
 * 「我会盖到原生视图上」—— 浮在界面最上层的东西自己报名,原生视图的占位格读表。
 *
 * 原生视图(内置浏览器的 `WebContentsView`)永远压在整页 DOM 之上,开不了洞。
 * 所以凡是会画在它上面的东西,都得让占位格知道「这一片被盖了」,占位格才会请主进程
 * 先拍快照、再把真视图藏起来(`electron/browser/layout.ts` 的 `occlude`;读表的是 `content/native-view/NativeViewSlot`)。没报名的
 * 浮层就会被真视图挡在下面,用户看到的是「设置打不开」「提示不见了」。
 *
 * 从前占位格只认两种:焦点树上 `float` / `modal` 档的作用域,和带 `data-float-body`
 * 的浮窗。舞台层(设置这类对话框)与全屏层都是 `layer` 档,不在里面。
 *
 * **只有装着工作台格子的宿主才戴它。** 提示、toast、下拉框列表、悬停预览这类小浮层走浮层层
 * (`ui/overlay-layer.ts`,画在叠在网页之上的透明原生视图里),网页不用让位,也就不戴这个标记。
 * 舞台层与全屏层里装的是格子(浏览器自己也可能在里面),搬不进浮层层,只能让网页让位。
 *
 * 治法是**能力自述、别人读表**:浮层在自己画出来的那块元素上戴
 * `data-native-cover`(用 `nativeCoverProps` 展开),占位格量的时候把所有戴着的、
 * 不包着自己的、与自己相交的都算作遮挡。占位格不认识任何具体的浮层。
 *
 * 规矩:
 * - 戴在**真正画出来的那一块**上(带遮罩的就戴在遮罩上,遮罩本身也算盖住)。
 * - 只给**压在工作台之上**的东西戴。工作台里的普通面板不戴 —— 它们与浏览器并排,
 *   不会盖上来。
 * - 一块浮层包着这个占位格(全屏层里放的就是浏览器自己、舞台面板里装的就是它)
 *   不算遮挡,否则它会把自己永远遮住。
 */

export const NATIVE_COVER_ATTR = 'data-native-cover'

/** 展开到浮层根元素上:`<div {...nativeCoverProps}>`。 */
export const nativeCoverProps = { [NATIVE_COVER_ATTR]: '' } as const

const SELECTOR = `[${NATIVE_COVER_ATTR}]`

function intersects(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** 此刻戴着标记、量得出大小的那几块浮层(不含包着 `host` 的)。 */
export function nativeCoversAround(host: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
    if (el.contains(host)) continue
    out.push(el)
  }
  return out
}

/** 有没有一块报了名的浮层压在 `rect` 上。 */
export function nativeCoverOver(host: HTMLElement, rect: DOMRect): boolean {
  for (const el of nativeCoversAround(host)) {
    const cover = el.getBoundingClientRect()
    if (cover.width <= 0 || cover.height <= 0) continue
    if (intersects(rect, cover)) return true
  }
  return false
}
