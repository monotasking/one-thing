import { runAfterCommit } from '../focus/after-commit'
import { focusTree } from '../focus/registry'
import { focusIntoRef } from '../workbench/focus-into'
import { contentKindOf, isKnownContent, mayCloseContent, parseRefId, refId } from '../workbench/kinds'
import { CENTER_REGION, edgeRegion, floatRegion, type RegionId } from '../workbench/regions'
import { regionOfLeafIn, regionOfRefIn, useWorkbenchStore } from '../workbench/store'
import { allTabsIn, findLeaf, type PaneLeafNode } from '../workbench/tree'
import { APPS_ITEM_ID, findItem, itemAvailable } from './items'
import { focusMark } from '../focus/hand-over'
import { itemIdOfResidentKind, stageLauncherOf } from './launchers'
import type { StageLauncher } from './launchers'
import { panelIdOf, panelRef } from './panel-ref'
import { nextFloatId, sideOfRegion } from './placement'
import { useStageStore } from './store'
import { LAYER_SCOPE_OF, showsOnScreen, summonSituationOfItem, summonSituationOfRef, type SummonIntent } from './summon'
import type { ContentRef } from '../workbench/kinds'
import type { OpenPlacement, StageState } from './types'

type StageView = StageState
type WorkbenchView = Pick<ReturnType<typeof useWorkbenchStore.getState>, 'regions' | 'full'>

const NO_FOCUS = { focusedOwner: null }
const parked = new Map<string, ContentRef>()

export function openPlacementOf(memory: StageState['memory'], itemId: string): OpenPlacement {
  const remembered = memory[itemId]
  if (remembered?.kind === 'edge') return { kind: 'edge', side: remembered.side }
  if (remembered) return { kind: remembered.kind }
  return findItem(itemId)?.defaultPlacement ?? { kind: 'float' }
}

export function itemIdOfRef(ref: ContentRef): string | null {
  const panel = panelIdOf(ref)
  if (panel !== null) return findItem(panel) ? panel : null
  return itemIdOfResidentKind(ref.kind)
}

function seatedRefs(itemId: string, regions: WorkbenchView['regions']): ContentRef[] {
  const kind = stageLauncherOf(itemId)?.residentKind
  if (kind) return allTabsIn(regions).filter((ref) => ref.kind === kind)
  const panel = panelRef(itemId)
  return regionOfRefIn(regions, refId(panel)) === null ? [] : [panel]
}

function stagedRefOf(itemId: string, stageId: string | null): ContentRef | null {
  if (stageId === null) return null
  const ref = findItem(stageId) ? panelRef(stageId) : parseRefId(stageId)
  return ref && itemIdOfRef(ref) === itemId ? ref : null
}

function visibleRefOf(itemId: string, stage: StageView, workbench: WorkbenchView): ContentRef | null {
  if (workbench.full) return itemIdOfRef(workbench.full.ref) === itemId ? workbench.full.ref : null
  const staged = stagedRefOf(itemId, stage.stageId)
  if (staged) return staged
  if (!stageLauncherOf(itemId)) return showsOnScreen(summonSituationOfItem(stage, itemId, NO_FOCUS)) ? panelRef(itemId) : null
  return (
    seatedRefs(itemId, workbench.regions).find(
      (ref) => showsOnScreen(summonSituationOfRef(workbench.regions, stage, refId(ref), NO_FOCUS)),
    ) ?? null
  )
}

export function isEntryVisible(itemId: string, stage: StageView, workbench: WorkbenchView): boolean {
  return visibleRefOf(itemId, stage, workbench) !== null
}

export function useEntryVisible(itemId: string): boolean {
  const regions = useWorkbenchStore((st) => st.regions)
  const full = useWorkbenchStore((st) => st.full)
  return useStageStore((stage) => isEntryVisible(itemId, stage, { regions, full }))
}

function hasContent(itemId: string): boolean {
  const { regions, full } = useWorkbenchStore.getState()
  if (full && itemIdOfRef(full.ref) === itemId) return true
  if (stagedRefOf(itemId, useStageStore.getState().stageId)) return true
  return seatedRefs(itemId, regions).length > 0
}

function parkedRefOf(itemId: string): ContentRef | null {
  const kind = stageLauncherOf(itemId)?.residentKind
  const hidden = useWorkbenchStore.getState().hidden.find((entry) => entry.ref.kind === kind)?.ref
  const ref = hidden ?? parked.get(itemId)
  return ref && isKnownContent(ref) ? ref : null
}

function regionForPlacement(placement: OpenPlacement, ref: ContentRef): RegionId {
  if (placement.kind === 'edge') return edgeRegion(placement.side)
  if (placement.kind !== 'float') return CENTER_REGION
  const already = regionOfRefIn(useWorkbenchStore.getState().regions, refId(ref))
  if (already?.startsWith('float:')) return already
  const winId = nextFloatId()
  useStageStore.getState().ensureFloatRect(winId)
  return floatRegion(winId)
}

export function placeEntryRef(
  itemId: string,
  ref: ContentRef,
  opts: { region?: RegionId; activate?: boolean } = {},
): void {
  const stage = useStageStore.getState()
  const activate = opts.activate === undefined ? {} : { activate: opts.activate }
  if (opts.region) {
    stage.placeRef(ref, opts.region, activate)
    return
  }
  const placement = openPlacementOf(stage.memory, itemId)
  if (opts.activate !== false && (placement.kind === 'full' || placement.kind === 'stage')) {
    showAlone(itemId, ref, placement.kind)
    return
  }
  stage.placeRef(ref, regionForPlacement(placement, ref), activate)
}

function showAlone(itemId: string, ref: ContentRef, form: 'full' | 'stage'): void {
  parked.set(itemId, ref)
  if (form === 'stage') {
    useStageStore.getState().showRefOnStage(ref)
    return
  }
  useWorkbenchStore.getState().detachRef(refId(ref))
  useWorkbenchStore.getState().enterFull(ref, null)
}

function hideAlone(itemId: string): boolean {
  const { full } = useWorkbenchStore.getState()
  if (full && itemIdOfRef(full.ref) === itemId) {
    useWorkbenchStore.getState().exitFullIfOpen()
    return true
  }
  if (stagedRefOf(itemId, useStageStore.getState().stageId)) {
    useStageStore.getState().closeStage()
    return true
  }
  return false
}

export function summonStageItem(itemId: string, intent: SummonIntent = 'toggle'): void {
  if (!itemAvailable(itemId)) return
  const launcher = stageLauncherOf(itemId)
  if (!launcher) {
    useStageStore.getState().summonItem(itemId, intent)
    return
  }
  if (intent !== 'reveal' && hideAlone(itemId)) return
  const visible = visibleRefOf(itemId, useStageStore.getState(), useWorkbenchStore.getState())
  if (visible && intent === 'press') {
    parked.set(itemId, visible)
    useStageStore.getState().summonRef(visible, intent)
    return
  }
  const wanted = launcher.dragRef?.() ?? seatedRefs(itemId, useWorkbenchStore.getState().regions)[0] ?? null
  if (wanted && useStageStore.getState().summonRef(wanted, intent) !== null) return
  useWorkbenchStore.getState().exitFullIfOpen()
  const kept = wanted ? null : parkedRefOf(itemId)
  if (kept) placeEntryRef(itemId, kept)
  else {
    openThenFocus(itemId, launcher)
    return
  }
  focusEntry(itemId)
}

function openThenFocus(itemId: string, launcher: StageLauncher): void {
  const unmoved = focusMark()
  const opening = launcher.open()
  if (!opening) {
    focusEntry(itemId)
    return
  }
  void opening.then(() => {
    if (unmoved()) focusEntry(itemId)
  })
}

function focusPlacedRef(ref: ContentRef): void {
  runAfterCommit(() => {
    if (focusIntoRef(refId(ref), 'open')) return
    const placement = placementOfRef(ref)
    if (!placement) return
    const layer = placement.kind === 'full' ? 'full-layer' : LAYER_SCOPE_OF[placement.kind]
    if (layer) focusTree.activateScope(layer, { reason: 'open' })
  })
}

function focusEntry(itemId: string): void {
  const ref = visibleRefOf(itemId, useStageStore.getState(), useWorkbenchStore.getState())
  if (ref) focusPlacedRef(ref)
}

export const pressStageItem = (itemId: string): void => summonStageItem(itemId, 'press')

export function openStageItemAt(itemId: string, placement: OpenPlacement): void {
  if (!itemAvailable(itemId)) return
  if (itemId !== APPS_ITEM_ID) hideAlone(APPS_ITEM_ID)
  const launcher = stageLauncherOf(itemId)
  const stage = useStageStore.getState()
  if (!launcher) {
    hideAlone(itemId)
    if (placement.kind === 'full') stage.closeItem(itemId)
    if (placement.kind === 'full') stage.rememberPlacement(itemId, placement)
    stage.openAs(itemId, placement)
    return
  }
  const { regions } = useWorkbenchStore.getState()
  const seated = seatedRefs(itemId, regions)
  const current =
    visibleRefOf(itemId, stage, useWorkbenchStore.getState())
    ?? launcher.dragRef?.()
    ?? seated[0]
    ?? parkedRefOf(itemId)
  hideAlone(itemId)
  if (placement.kind === 'edge' && !stage.shelfHasRoom(placement.side)) return
  stage.rememberPlacement(itemId, placement)
  if (!current || (seated.length === 0 && !parkedRefOf(itemId))) {
    openThenFocus(itemId, launcher)
    return
  }
  if (placement.kind === 'full' || placement.kind === 'stage') {
    showAlone(itemId, current, placement.kind)
    return
  }
  const region = regionForPlacement(placement, current)
  for (const ref of seated) if (refId(ref) !== refId(current)) stage.placeRef(ref, region, { activate: false })
  stage.placeRef(current, region)
}

export function moveEntryTo(itemId: string, placement: OpenPlacement): void {
  openStageItemAt(itemId, placement)
  focusEntry(itemId)
}

export function moveLooseRefTo(ref: ContentRef, placement: OpenPlacement): void {
  placeLooseRef(ref, placement)
  focusPlacedRef(ref)
}

export function setItemPlacement(itemId: string, placement: OpenPlacement): void {
  if (hasContent(itemId)) openStageItemAt(itemId, placement)
  else useStageStore.getState().rememberPlacement(itemId, placement)
}

export async function closeStageEntry(itemId: string): Promise<void> {
  const { regions } = useWorkbenchStore.getState()
  const alone = visibleRefOf(itemId, useStageStore.getState(), useWorkbenchStore.getState())
  if (!stageLauncherOf(itemId)) {
    if (!hideAlone(itemId)) useStageStore.getState().closeItem(itemId)
    return
  }
  const refs = new Map([...seatedRefs(itemId, regions), ...(alone ? [alone] : [])].map((ref) => [refId(ref), ref]))
  for (const ref of refs.values()) {
    if (!(await mayCloseContent(ref))) return
    if (alone && refId(alone) === refId(ref)) hideAlone(itemId)
    if (useWorkbenchStore.getState().closeRef(ref) === 'absent') contentKindOf(ref.kind)?.dispose?.(ref)
  }
  parked.delete(itemId)
}

if (import.meta.hot) import.meta.hot.dispose(() => parked.clear())

export const isEntryOpen = (itemId: string): boolean => hasContent(itemId)

function placementOfRegionId(region: RegionId | null): OpenPlacement | null {
  if (region === null) return null
  const side = sideOfRegion(region)
  if (side) return { kind: 'edge', side }
  return region === CENTER_REGION ? { kind: 'center' } : { kind: 'float' }
}

export function placementOfRef(ref: ContentRef): OpenPlacement | null {
  const id = refId(ref)
  const { regions, full } = useWorkbenchStore.getState()
  if (full && refId(full.ref) === id) return { kind: 'full' }
  const { stageId } = useStageStore.getState()
  if (stageId !== null && (stageId === id || refId(panelRef(stageId)) === id)) return { kind: 'stage' }
  return placementOfRegionId(regionOfRefIn(regions, id))
}

export function currentPlacementOf(itemId: string): OpenPlacement {
  const stage = useStageStore.getState()
  const workbench = useWorkbenchStore.getState()
  const at = visibleRefOf(itemId, stage, workbench) ?? seatedRefs(itemId, workbench.regions)[0]
  return (at ? placementOfRef(at) : null) ?? openPlacementOf(stage.memory, itemId)
}

export function placeLooseRef(ref: ContentRef, placement: OpenPlacement): void {
  const stage = useStageStore.getState()
  if (placement.kind === 'edge' && !stage.shelfHasRoom(placement.side)) return
  useWorkbenchStore.getState().exitFullIfOpen()
  if (placement.kind === 'stage') {
    stage.showRefOnStage(ref)
    return
  }
  if (placement.kind === 'full') {
    if (stage.stageId === refId(ref)) stage.closeStage()
    useWorkbenchStore.getState().enterFull(ref)
    return
  }
  stage.placeRef(ref, regionForPlacement(placement, ref))
}

export async function closeLooseRef(ref: ContentRef): Promise<void> {
  if (!(await mayCloseContent(ref))) return
  const stage = useStageStore.getState()
  if (stage.stageId === refId(ref)) stage.closeStage()
  const { full } = useWorkbenchStore.getState()
  if (full && refId(full.ref) === refId(ref)) useWorkbenchStore.getState().exitFullIfOpen()
  if (useWorkbenchStore.getState().closeRef(ref) === 'absent') contentKindOf(ref.kind)?.dispose?.(ref)
}

const panelKeyOf = (ref: ContentRef): string => itemIdOfRef(ref) ?? `kind:${ref.kind}`

export function panelTabsOf(leaf: PaneLeafNode, region: string | null): number[] {
  const active = leaf.tabs[leaf.active]
  if (!active || !region?.startsWith('edge:')) return leaf.tabs.map((_, index) => index)
  const key = panelKeyOf(active)
  return leaf.tabs.flatMap((ref, index) => (panelKeyOf(ref) === key ? [index] : []))
}

export function leafIndexOfDrop(leaf: PaneLeafNode, region: string | null, at: number): number {
  const shown = panelTabsOf(leaf, region)
  if (shown.length === leaf.tabs.length) return at
  if (at < shown.length) return shown[at]
  return (shown[shown.length - 1] ?? leaf.tabs.length - 1) + 1
}

function leafById(leafId: string): PaneLeafNode | null {
  for (const tree of Object.values(useWorkbenchStore.getState().regions)) {
    const leaf = findLeaf(tree, leafId)
    if (leaf) return leaf
  }
  return null
}

export function looseTabsBehind(leafId: string): ContentRef[] {
  const leaf = leafById(leafId)
  const active = leaf?.tabs[leaf.active]
  if (!leaf || !active) return []
  const region = regionOfLeafIn(useWorkbenchStore.getState().regions, leafId)
  const shown = new Set(panelTabsOf(leaf, region))
  return leaf.tabs.filter((ref, index) => !shown.has(index) && itemIdOfRef(ref) === null)
}

export function showTabInLeaf(leafId: string, ref: ContentRef): void {
  const at = leafById(leafId)?.tabs.findIndex((tab) => refId(tab) === refId(ref)) ?? -1
  if (at >= 0) useWorkbenchStore.getState().activateTab(leafId, at)
}

export function noteLanding(ref: ContentRef): void {
  const itemId = itemIdOfRef(ref)
  const placement = placementOfRef(ref)
  if (itemId && placement && stageLauncherOf(itemId)) useStageStore.getState().rememberPlacement(itemId, placement)
}

export function openFromApps(itemId: string): void {
  hideAlone(APPS_ITEM_ID)
  summonStageItem(itemId, 'reveal')
}
