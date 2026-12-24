import type { ShelfSide } from '../../stage/types'
import type { ContentRef } from '../../workbench/kinds'

export const SHELF_PICKER_KIND = 'shelf-picker'

export function shelfPickerRef(side: ShelfSide): ContentRef {
  return { kind: SHELF_PICKER_KIND, key: side }
}

export function shelfPickerSideOf(ref: ContentRef): ShelfSide | null {
  if (ref.kind !== SHELF_PICKER_KIND) return null
  return ref.key === 'left' || ref.key === 'right' || ref.key === 'bottom' ? ref.key : null
}
