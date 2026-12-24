import { shelfPickerRef } from '../content/kinds/shelf-picker-ref'
import { edgeRegion } from '../workbench/regions'
import { useWorkbenchStore } from '../workbench/store'
import { isEntryOpen, openStageItemAt } from './entries'
import { itemAvailable, STAGE_ITEMS } from './items'
import { useStageStore } from './store'
import type { ShelfSide } from './types'

export function useShelfOpen(side: ShelfSide): boolean {
  const occupied = useWorkbenchStore((st) => st.regions[edgeRegion(side)] !== undefined)
  const collapsed = useStageStore((st) => st.shelves[side].collapsed)
  return occupied && !collapsed
}

export function toggleShelf(side: ShelfSide): void {
  const stage = useStageStore.getState()
  if (useWorkbenchStore.getState().regions[edgeRegion(side)] !== undefined) {
    if (stage.shelves[side].collapsed && !stage.shelfHasRoom(side)) return
    stage.toggleShelfCollapsed(side)
    return
  }
  const usual = STAGE_ITEMS.find((item) => item.fillsShelf === side && itemAvailable(item.id) && !isEntryOpen(item.id))
  if (usual) openStageItemAt(usual.id, { kind: 'edge', side })
  else stage.placeRef(shelfPickerRef(side), edgeRegion(side))
}
