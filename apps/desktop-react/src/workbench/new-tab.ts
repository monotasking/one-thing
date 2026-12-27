import { create } from 'zustand'
import { useStageStore } from '../stage/store'
import type { ContentRef } from './kinds'
import { edgeRegion } from './regions'
import { regionOfLeafIn, useWorkbenchStore } from './store'

export const useNewTabMenu = create<{ leafId: string | null }>(() => ({ leafId: null }))

export const openNewTabMenu = (leafId: string): void => useNewTabMenu.setState({ leafId })

export const closeNewTabMenu = (): void => useNewTabMenu.setState({ leafId: null })

const ADDABLE_SHELVES: readonly string[] = [edgeRegion('right'), edgeRegion('bottom')]

export const isAddableShelf = (region: string | null): boolean => region !== null && ADDABLE_SHELVES.includes(region)

export function seatInLeaf(leafId: string): (ref: ContentRef) => void {
  const region = regionOfLeafIn(useWorkbenchStore.getState().regions, leafId)
  return (ref) => {
    const { regions, moveRefIntoLeaf } = useWorkbenchStore.getState()
    if (regionOfLeafIn(regions, leafId)) moveRefIntoLeaf(ref, leafId, { activate: true })
    else if (region) useStageStore.getState().placeRef(ref, region)
  }
}
