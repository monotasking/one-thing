import { leavesOf, refIdsOf } from '../workbench/tree'
import { CENTER_REGION, edgeRegion, floatRegion } from '../workbench/regions'
import { panelIdOf, panelRef } from './panel-ref'
import { SHELF_SIDES } from './transitions'
import type { PaneLeafNode, PaneNode } from '../workbench/tree'
import type { RegionId } from '../workbench/regions'
import type { Placement, ShelfSide, ShelfState, StageState } from './types'

const EDGE_PREFIX = 'edge:'
const FLOAT_PREFIX = 'float:'

export function placementOfRegion(region: string): Placement | null {
  if (region.startsWith(EDGE_PREFIX)) {
    const side = region.slice(EDGE_PREFIX.length) as ShelfSide
    return SHELF_SIDES.includes(side) ? { kind: 'edge', side } : null
  }
  if (region.startsWith(FLOAT_PREFIX)) return { kind: 'float' }
  if (region === CENTER_REGION) return { kind: 'center' }
  return null
}

export function floatIdOfRegion(region: string): string | null {
  return region.startsWith(FLOAT_PREFIX) ? region.slice(FLOAT_PREFIX.length) : null
}

export function regionOfPlacement(placement: Placement, floatId: string): RegionId | null {
  if (placement.kind === 'edge') return edgeRegion(placement.side)
  if (placement.kind === 'float') return floatRegion(floatId)
  if (placement.kind === 'center') return CENTER_REGION
  return null
}

export function panelIdsOf(node: PaneNode): string[] {
  const out: string[] = []
  for (const leaf of leavesOf(node)) {
    for (const tab of leaf.tabs) {
      const id = panelIdOf(tab)
      if (id !== null) out.push(id)
    }
  }
  return out
}

export function visiblePanelIdsOf(node: PaneNode): string[] {
  const out: string[] = []
  for (const leaf of leavesOf(node)) {
    const active = leaf.tabs[leaf.active]
    const id = active ? panelIdOf(active) : null
    if (id !== null) out.push(id)
  }
  return out
}

export function regionOfPanel(
  regions: Record<string, PaneNode>,
  id: string,
): RegionId | null {
  for (const [region, tree] of Object.entries(regions)) {
    if (panelIdsOf(tree).includes(id)) return region as RegionId
  }
  return null
}

export function leafIndexForPanelIndex(leaf: PaneLeafNode, panelIndex: number): number {
  if (panelIndex <= 0) return 0
  let seen = 0
  for (let at = 0; at < leaf.tabs.length; at += 1) {
    if (panelIdOf(leaf.tabs[at]) === null) continue
    if (seen === panelIndex) return at
    seen += 1
  }
  return leaf.tabs.length
}

export { panelRef, panelIdOf }

export interface ResidencyProjection {
  placements: Record<string, Placement>
  centerVisible: string[]
  shelves: Record<ShelfSide, ShelfState>
  floatOrder: string[]
  shelfNailOrder: ShelfSide[]
}

export interface TransientForms {
  stageId: string | null
}

export function projectResidency(
  regions: Record<string, PaneNode>,
  prev: Pick<StageState, 'shelves' | 'floatOrder' | 'shelfNailOrder'>,
  transient: TransientForms,
): ResidencyProjection {
  const placements: Record<string, Placement> = {}
  for (const [region, tree] of Object.entries(regions)) {
    const placement = placementOfRegion(region)
    if (!placement) continue
    for (const id of panelIdsOf(tree)) placements[id] = placement
  }
  if (transient.stageId) placements[transient.stageId] = { kind: 'stage' }

  const shelves = {} as Record<ShelfSide, ShelfState>
  for (const side of SHELF_SIDES) {
    const tree = regions[edgeRegion(side)]
    const base = prev.shelves[side]
    shelves[side] = {
      ...base,
      occupied: tree ? refIdsOf(tree).length > 0 : false,
      tabs: tree ? panelIdsOf(tree) : [],
      visible: tree ? visiblePanelIdsOf(tree) : [],
      activeId: tree ? (visiblePanelIdsOf(tree)[0] ?? null) : null,
    }
  }

  const alive = prev.floatOrder.filter((id) => regions[floatRegion(id)] !== undefined)
  const known = new Set(alive)
  const fresh: string[] = []
  for (const region of Object.keys(regions)) {
    const id = floatIdOfRegion(region)
    if (id !== null && !known.has(id)) fresh.push(id)
  }
  const floatOrder = fresh.length === 0 && alive.length === prev.floatOrder.length
    ? prev.floatOrder
    : [...alive, ...fresh]

  const nailedNow = SHELF_SIDES.filter((side) => (shelves[side].tabs ?? []).length > 0)
  const stillNailed = (prev.shelfNailOrder ?? []).filter((side) => nailedNow.includes(side))
  const newlyNailed = nailedNow.filter((side) => !stillNailed.includes(side))
  const shelfNailOrder =
    newlyNailed.length === 0 && stillNailed.length === (prev.shelfNailOrder ?? []).length
      ? (prev.shelfNailOrder ?? [])
      : [...stillNailed, ...newlyNailed]

  const center = regions[CENTER_REGION]
  const centerVisible = center ? visiblePanelIdsOf(center) : []
  return { placements, centerVisible, shelves, floatOrder, shelfNailOrder }
}

export function sameProjection(
  a: ResidencyProjection,
  b: Pick<StageState, 'placements' | 'centerVisible' | 'shelves' | 'floatOrder' | 'shelfNailOrder'>,
): boolean {
  if (!samePlacementTable(a.placements, b.placements)) return false
  if (!sameIds(a.centerVisible, b.centerVisible ?? [])) return false
  if (a.floatOrder !== b.floatOrder && !sameIds(a.floatOrder, b.floatOrder)) return false
  if (a.shelfNailOrder !== b.shelfNailOrder && !sameIds(a.shelfNailOrder, b.shelfNailOrder ?? [])) {
    return false
  }
  for (const side of SHELF_SIDES) {
    const x = a.shelves[side]
    const y = b.shelves[side]
    if (!y) return false
    if (x.activeId !== y.activeId) return false
    if ((x.occupied ?? (x.tabs ?? []).length > 0) !== (y.occupied ?? (y.tabs ?? []).length > 0)) return false
    if (!sameIds(x.tabs ?? [], y.tabs ?? [])) return false
    if (!sameIds(x.visible ?? [], y.visible ?? [])) return false
    if (x.thickness !== y.thickness || x.collapsed !== y.collapsed) return false
  }
  return true
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, at) => id === b[at])
}

function samePlacementTable(
  a: Record<string, Placement>,
  b: Record<string, Placement>,
): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    const x = a[key]
    const y = b[key]
    if (!y || x.kind !== y.kind) return false
    if (x.kind === 'edge' && y.kind === 'edge' && x.side !== y.side) return false
  }
  return true
}
