import { t, useT } from '../../i18n'
import { openStageItemAt } from '../../stage/entries'
import type { ShelfSide } from '../../stage/types'
import { registerContentKind, type ContentRef } from '../../workbench/kinds'
import { useWorkbenchStore } from '../../workbench/store'
import { AppsGrid } from '../AppsPanel'
import { SHELF_PICKER_KIND, shelfPickerRef, shelfPickerSideOf } from './shelf-picker-ref'

function ShelfPicker({ side }: { side: ShelfSide }) {
  const t = useT()
  return (
    <AppsGrid
      testId="shelf-picker"
      hint={t('shelf.pickAppHint')}
      onOpen={(itemId) => {
        openStageItemAt(itemId, { kind: 'edge', side })
        useWorkbenchStore.getState().closeRef(shelfPickerRef(side))
      }}
    />
  )
}

registerContentKind(
  {
    id: SHELF_PICKER_KIND,
    singleton: true,
    level: 'space',
    exists: (ref: ContentRef) => shelfPickerSideOf(ref) !== null,
    title: () => ({ text: t('shelf.pickApp') }),
    icon: () => 'LayoutGrid',
    render: (ref: ContentRef) => {
      const side = shelfPickerSideOf(ref)
      return side ? <ShelfPicker side={side} /> : null
    },
  },
  import.meta.hot,
)
