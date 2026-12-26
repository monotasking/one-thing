import { t, useT } from '../../i18n'
import { openStageItemAt } from '../../stage/entries'
import type { ShelfSide } from '../../stage/types'
import { stageLauncherOf } from '../../stage/launchers'
import { refId, registerContentKind, type ContentRef } from '../../workbench/kinds'
import { useWorkbenchStore } from '../../workbench/store'
import { seatOfRefIn } from '../../workbench/tree'
import { AppsGrid } from '../AppsPanel'
import { SHELF_PICKER_KIND, shelfPickerRef, shelfPickerSideOf } from './shelf-picker-ref'

async function openInShelf(itemId: string, side: ShelfSide): Promise<void> {
  const picker = shelfPickerRef(side)
  const seat = seatOfRefIn(useWorkbenchStore.getState().regions, refId(picker))
  const create = stageLauncherOf(itemId)?.create
  if (create && seat) await create(seat.leafId)
  else openStageItemAt(itemId, { kind: 'edge', side })
  useWorkbenchStore.getState().closeRef(picker)
}

function ShelfPicker({ side }: { side: ShelfSide }) {
  const t = useT()
  return (
    <AppsGrid
      testId="shelf-picker"
      seatable
      hint={t('shelf.pickAppHint')}
      onOpen={(itemId) => void openInShelf(itemId, side)}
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
