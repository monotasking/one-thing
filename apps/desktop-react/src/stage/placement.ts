import { useWorkbenchStore } from '../workbench/store'
import { contentFits, parseRefId, refId } from '../workbench/kinds'
import { CENTER_REGION, edgeRegion, floatRegion } from '../workbench/regions'
import { findLeaf, leavesOf } from '../workbench/tree'
import { findItem, fixedPlacementOf } from './items'
import { panelIdOf, panelRef } from './panel-ref'
import { floatIdOfRegion, leafIndexForPanelIndex, regionOfPanel } from './residency'
import {
  canNailShelf,
  clampFloatRect,
  EXCLUSIVE_FORMS,
  freshFloatRect as T_freshFloatRect,
  memoryOf,
  placementOf,
  SHELF_SIDES,
} from './transitions'
import type { PaneNode } from '../workbench/tree'
import type { RegionId } from '../workbench/regions'
import type { ContentRef, ContentRefId } from '../workbench/kinds'
import type {
  FloatRect,
  PlacementTarget,
  PlacementMemory,
  ShelfSide,
  StageState,
  Viewport,
} from './types'

export type StagePatch = Partial<
  Pick<
    StageState,
    'stageId' | 'floats' | 'floatOrder' | 'memory' | 'shelves' | 'flashPinned' | 'flashSide'
  >
>

export interface PlacementDeps {
  stage(): StageState
  patchStage(patch: StagePatch): void
  viewport(): Viewport
}

const workbench = () => useWorkbenchStore.getState()

function regionOfItem(id: string): RegionId | null {
  return regionOfPanel(workbench().regions, id)
}

function placeItemIn(id: string, region: RegionId, panelIndex?: number): void {
  const ref = panelRef(id)
  const at = panelIndex === undefined ? undefined : leafIndexAt(region, panelIndex)
  workbench().moveRef(ref, region, { at })
}

function leafIndexAt(region: RegionId, panelIndex: number): number | undefined {
  const tree = workbench().regions[region]
  if (!tree) return undefined
  const leaf = leavesOf(tree)[0]
  return leaf ? leafIndexForPanelIndex(leaf, panelIndex) : undefined
}

function detachItem(id: string): void {
  workbench().detachRef(refId(panelRef(id)))
}

function remember(deps: PlacementDeps, id: string, m: PlacementMemory | null): void {
  if (!m || fixedPlacementOf(id)) return
  deps.patchStage({ memory: { ...deps.stage().memory, [id]: m } })
}

function rememberLanding(deps: PlacementDeps, id: string): void {
  const region = regionOfItem(id)
  const state = deps.stage()
  if (region === null) {
    if (state.stageId === id) remember(deps, id, { kind: 'stage' })
    return
  }
  if (region.startsWith('float:')) {
    const rect = state.floats[id] ?? freshFloatRect(deps)
    remember(deps, id, { kind: 'float', rect })
    return
  }
  if (region === CENTER_REGION) {
    remember(deps, id, { kind: 'center' })
    return
  }
  const side = sideOfRegion(region)
  if (!side) return
  remember(deps, id, { kind: 'edge', side, index: panelIndexOf(region, id) })
}

export function sideOfRegion(region: RegionId): ShelfSide | null {
  const side = region.startsWith('edge:') ? (region.slice(5) as ShelfSide) : null
  return side && SHELF_SIDES.includes(side) ? side : null
}

function panelIndexOf(region: RegionId, id: string): number {
  const tree = workbench().regions[region]
  if (!tree) return 0
  let seen = 0
  for (const leaf of leavesOf(tree)) {
    for (const tab of leaf.tabs) {
      const panel = panelIdOf(tab)
      if (panel === null) continue
      if (panel === id) return seen
      seen += 1
    }
  }
  return seen
}

function freshFloatRect(deps: PlacementDeps): FloatRect {
  return T_freshFloatRect(deps.stage(), deps.viewport())
}

export type PlacementOutcome =
  | { kind: 'full' }
  | { kind: 'refused'; reason: 'shelf-budget'; side: ShelfSide }
  | null

export function placeAs(
  deps: PlacementDeps,
  id: string,
  wanted: PlacementTarget,
  edgeIndex?: number,
): PlacementOutcome {
  const viewport = deps.viewport()
  const placement = wanted.kind === 'closed' ? wanted : (fixedPlacementOf(id) ?? wanted)

  if (placement.kind === 'closed') {
    closeItem(deps, id)
    return null
  }

  if (placement.kind === 'full') {
    return { kind: 'full' }
  }

  if (EXCLUSIVE_FORMS.includes(placement.kind)) {
    detachItem(id)
    deps.patchStage({ stageId: id })
    remember(deps, id, { kind: 'stage' })
    return null
  }

  if (placement.kind === 'edge' && !canNailShelf(deps.stage(), placement.side, viewport)) {
    return { kind: 'refused', reason: 'shelf-budget', side: placement.side }
  }

  clearTransientOf(deps, id)

  if (placement.kind === 'center') {
    placeItemIn(id, CENTER_REGION)
    activateInLeaf(CENTER_REGION, id)
    rememberLanding(deps, id)
    return null
  }

  if (placement.kind === 'edge') {
    placeItemIn(id, edgeRegion(placement.side), edgeIndex)
    setShelfCollapsed(deps, placement.side, false)
    activateInLeaf(edgeRegion(placement.side), id)
    rememberLanding(deps, id)
    return null
  }

  const rect = clampFloatRect(deps.stage().floats[id] ?? freshFloatRect(deps), viewport)
  deps.patchStage({ floats: { ...deps.stage().floats, [id]: rect } })
  placeItemIn(id, floatRegion(id))
  rememberLanding(deps, id)
  return null
}

function clearTransientOf(deps: PlacementDeps, id: string): void {
  const state = deps.stage()
  if (state.stageId === id) deps.patchStage({ stageId: null })
}

function activateInLeaf(region: RegionId, id: string): void {
  activateRefIn(region, refId(panelRef(id)))
}

function activateRefIn(region: RegionId, target: ContentRefId): void {
  const store = workbench()
  const tree = store.regions[region]
  if (!tree) return
  for (const leaf of leavesOf(tree)) {
    const at = leaf.tabs.findIndex((tab) => refId(tab) === target)
    if (at >= 0) {
      store.activateTab(leaf.id, at)
      return
    }
  }
}

export function closeItem(deps: PlacementDeps, id: string): void {
  const before = deps.stage()
  if (placementOf(before, id).kind === 'closed') return
  remember(deps, id, memoryOf(before, id))
  clearTransientOf(deps, id)
  detachItem(id)
}

export function showRefOnStage(deps: PlacementDeps, ref: ContentRef): void {
  workbench().detachRef(refId(ref))
  deps.patchStage({ stageId: refId(ref) })
}

export function refOfStageId(stageId: string): ContentRef | null {
  return findItem(stageId) ? panelRef(stageId) : parseRefId(stageId)
}

export function openFromMemory(
  deps: PlacementDeps,
  id: string,
  m: PlacementMemory,
): PlacementOutcome {
  if (m.kind === 'stage') return placeAs(deps, id, { kind: 'stage' })
  if (m.kind === 'full') return placeAs(deps, id, { kind: 'full' })
  if (m.kind === 'center') return placeAs(deps, id, { kind: 'center' })
  if (m.kind === 'edge') return placeAs(deps, id, { kind: 'edge', side: m.side }, m.index)
  if (m.rect) {
    const rect = clampFloatRect(m.rect, deps.viewport())
    deps.patchStage({ floats: { ...deps.stage().floats, [id]: rect } })
  }
  return placeAs(deps, id, { kind: 'float' })
}

export function focusFloatIn(deps: PlacementDeps, id: string): void {
  const order = deps.stage().floatOrder
  const at = order.indexOf(id)
  if (at < 0 || at === order.length - 1) return
  deps.patchStage({ floatOrder: [...order.filter((x) => x !== id), id] })
}

export function activateShelfTabIn(_deps: PlacementDeps, side: ShelfSide, id: string): void {
  activateInLeaf(edgeRegion(side), id)
}

export function setShelfCollapsed(deps: PlacementDeps, side: ShelfSide, collapsed: boolean): void {
  const shelves = deps.stage().shelves
  if (shelves[side].collapsed === collapsed && shelves[side].collapsedBy === undefined) return
  deps.patchStage({
    shelves: { ...shelves, [side]: { ...shelves[side], collapsed, collapsedBy: undefined } },
  })
}

export function revealRegionIn(deps: PlacementDeps, region: RegionId): void {
  const side = sideOfRegion(region)
  if (side) {
    setShelfCollapsed(deps, side, false)
    return
  }
  const floatId = floatIdOfRegion(region)
  if (floatId !== null) focusFloatIn(deps, floatId)
}

export function closeShelf(deps: PlacementDeps, side: ShelfSide): void {
  const region = edgeRegion(side)
  const tree = workbench().regions[region]
  if (!tree) return
  const before = deps.stage()
  const memory = { ...before.memory }
  for (const id of panelsOf(tree)) {
    const at = memoryOf(before, id)
    if (at) memory[id] = at
  }
  workbench().closeRegion(region)
  deps.patchStage({ memory })
}

export function closeFloat(deps: PlacementDeps, floatId: string): void {
  const region = floatRegion(floatId)
  const tree = workbench().regions[region]
  if (!tree) return
  const before = deps.stage()
  const memory = { ...before.memory }
  for (const id of panelsOf(tree)) {
    const m = memoryOf(before, id)
    if (m) memory[id] = m
  }
  workbench().hideRegion(region)
  deps.patchStage({ memory })
}

function panelsOf(tree: PaneNode): string[] {
  const out: string[] = []
  for (const leaf of leavesOf(tree)) {
    for (const tab of leaf.tabs) {
      const id = panelIdOf(tab)
      if (id !== null) out.push(id)
    }
  }
  return out
}

export function closeStage(deps: PlacementDeps): void {
  const id = deps.stage().stageId
  if (id === null) return
  if (findItem(id)) closeItem(deps, id)
  else deps.patchStage({ stageId: null })
}

export function placeRefIn(
  deps: PlacementDeps,
  ref: ContentRef,
  region: RegionId,
  opts: { rect?: FloatRect; activate?: boolean } = {},
): PlacementOutcome {
  const id = panelIdOf(ref)
  if (id !== null) {
    const side = sideOfRegion(region)
    if (side) return placeAs(deps, id, { kind: 'edge', side })
    if (region.startsWith('float:')) return placeAs(deps, id, { kind: 'float' })
    if (region === CENTER_REGION) return placeAs(deps, id, { kind: 'center' })
  }
  if (!contentFits(ref, region)) return null
  const side = sideOfRegion(region)
  if (side && !canNailShelf(deps.stage(), side, deps.viewport())) {
    return { kind: 'refused', reason: 'shelf-budget', side }
  }
  if (deps.stage().stageId === refId(ref)) deps.patchStage({ stageId: null })
  workbench().moveRef(ref, region, opts.activate === undefined ? {} : { activate: opts.activate })
  if (side) {
    setShelfCollapsed(deps, side, false)
    return null
  }
  const floatId = region.startsWith('float:') ? region.slice('float:'.length) : null
  if (floatId === null) return null
  const viewport = deps.viewport()
  const rect = clampFloatRect(
    opts.rect ?? deps.stage().floats[floatId] ?? freshFloatRect(deps),
    viewport,
  )
  deps.patchStage({ floats: { ...deps.stage().floats, [floatId]: rect } })
  return null
}

export function placeFloatIn(deps: PlacementDeps, winId: string, side: ShelfSide): PlacementOutcome {
  const region = floatRegion(winId)
  const tree = workbench().regions[region]
  if (!tree) return null
  const leaves = leavesOf(tree)
  const refs = leaves.flatMap((leaf) => leaf.tabs)
  if (refs.length === 0 || !refs.every((ref) => contentFits(ref, edgeRegion(side)))) return null
  const first = leaves[0]
  const active = first?.tabs[first.active] ?? refs[0]
  if (!canNailShelf(deps.stage(), side, deps.viewport())) {
    return { kind: 'refused', reason: 'shelf-budget', side }
  }
  for (const ref of refs) placeRefIn(deps, ref, edgeRegion(side))
  activateRefIn(edgeRegion(side), refId(active))
  if (!findItem(winId) && winId in deps.stage().floats) {
    const { [winId]: _gone, ...floats } = deps.stage().floats
    deps.patchStage({ floats })
  }
  return null
}

let floatSeq = 0
const floatBoot = Date.now().toString(36).slice(-5)

export function placeShelfInFloat(deps: PlacementDeps, side: ShelfSide): void {
  const tree = workbench().regions[edgeRegion(side)]
  if (!tree) return
  const leaves = leavesOf(tree)
  const refs = leaves.flatMap((leaf) => leaf.tabs)
  const active = leaves[0]?.tabs[leaves[0].active]
  if (!active) return
  const anchor = refs.find((ref) => panelIdOf(ref) !== null)
  const winId = anchor ? panelIdOf(anchor)! : nextFloatId()
  const region = floatRegion(winId)
  placeRefIn(deps, anchor ?? refs[0], region)
  for (const ref of refs) if (ref !== (anchor ?? refs[0])) workbench().moveRef(ref, region)
  activateRefIn(region, refId(active))
  focusFloatIn(deps, winId)
}

export function nextFloatId(): string {
  floatSeq += 1
  return `win-${floatBoot}-${floatSeq}`
}

export function regionHasLeaf(region: RegionId, leafId: string): boolean {
  const tree = workbench().regions[region]
  return tree ? findLeaf(tree, leafId) !== null : false
}

export { regionOfItem }

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    floatSeq = 0
  })
}
