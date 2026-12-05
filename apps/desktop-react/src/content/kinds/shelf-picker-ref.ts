import type { ShelfSide } from '../../stage/types'
import type { ContentRef } from '../../workbench/kinds'

/**
 * **「这一栏还没有标签」时开出来的那格应用清单**(2026-11-24)。
 *
 * 顶栏那颗右侧栏 / 底栏钮在没有住户时点下去,开的就是这一格:一条架子空着的时候
 * 不该什么都不发生。它不是 Dock 上的一块瓦 —— 只从架子的空态进来,所以没有
 * `STAGE_ITEMS` 那一行,位置记忆也不会占着任何一块真瓦。
 *
 * 种类名与引用的产地在这里(照 `stage/panel-ref.ts` 的形):`ShelfToggle` 只读
 * `shelfPickerRef`,应用清单那一头只读 `shelfPickerSideOf`,两边不再各写一个
 * 字面量。
 */
export const SHELF_PICKER_KIND = 'shelf-picker'

/** 某一侧的空架子清单。一个引用 = 一条边(那格清单不给别的边用)。 */
export function shelfPickerRef(side: ShelfSide): ContentRef {
  return { kind: SHELF_PICKER_KIND, key: side }
}

/** 这一格是哪条边的清单;不是这种内容 / 边名认不出时答 `null`。 */
export function shelfPickerSideOf(ref: ContentRef): ShelfSide | null {
  if (ref.kind !== SHELF_PICKER_KIND) return null
  return ref.key === 'left' || ref.key === 'right' || ref.key === 'bottom' ? ref.key : null
}
