import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { focusTree } from '../focus/registry'
import { useWorkbenchStore } from '../workbench/store'
import { STAGE_ITEMS, findItem } from './items'
import { panelRef } from './panel-ref'
import { refId, residencyLevelOf } from '../workbench/kinds'
import {
  LAYER_SCOPE_OF,
  requestFocusOnOpen,
  summonFromSituation,
  summonSituationOfRef,
  summonTransition,
  type SummonAction,
  type SummonIntent,
  type SummonWhere,
} from './summon'
import { seatOfRefIn, type RefSeat } from '../workbench/tree'
import { activateScopeAfterCommit } from '../focus/after-commit'
import * as T from './transitions'
import * as P from './placement'
import { foldLegacyStageFurniture, stashLegacyStageResidency } from './legacy-furniture'
import { nextLeafId } from '../workbench/ids'
import { floatIdOfRegion, projectResidency, sameProjection } from './residency'
import type { ContentRef, ContentRefId } from '../workbench/kinds'
import { CENTER_REGION, type RegionId } from '../workbench/regions'
import type { FocusScopeId } from '../focus/types'
import { t, type Locale } from '../i18n'
import { announce } from '../ui/a11y/live-region'
import {
  spreadSpace,
  stashSpace,
  type PerSpaceSpec,
  type PerSpaceState,
} from '../workspace/per-space'
import type {
    FloatRect,
  OpenPlacement,
  Placement,
  PlacementTarget,
  ShelfSide,
  StageItemSpec,
  StageSettings,
  StageState,
  Viewport,
} from './types'

interface StageStore extends StageState, StageSettings, PerSpaceState<T.StageFurniture> {
  items: StageItemSpec[]
  openAs: (id: string, placement: PlacementTarget) => void
  placeRef: (ref: ContentRef, region: RegionId, opts?: { rect?: FloatRect; activate?: boolean }) => void
  summonItem: (id: string, intent?: SummonIntent) => void
  showRefOnStage: (ref: ContentRef) => void
  rememberPlacement: (id: string, placement: OpenPlacement) => void
  shelfHasRoom: (side: ShelfSide) => boolean
  summonRef: (ref: ContentRef, intent?: SummonIntent) => SummonWhere['kind'] | null
  closeItem: (id: string) => void
  closeStage: () => void
  escapeTopmost: () => boolean
  floatWindowToEdge: (winId: string, side: ShelfSide) => void
  focusFloat: (id: string) => void
  ensureFloatRect: (id: string) => void
  moveFloat: (id: string, x: number, y: number) => void
  resizeFloat: (id: string, rect: FloatRect) => void
  reclampFloats: (viewport: Viewport) => void
  activateShelfTab: (side: ShelfSide, id: string) => void
  toggleShelfCollapsed: (side: ShelfSide) => void
  revealRegion: (region: RegionId) => void
  closeShelf: (side: ShelfSide) => void
  shelfToFloat: (side: ShelfSide) => void
  closeFloat: (id: string) => void
  setShelfThickness: (side: ShelfSide, thickness: number) => void
  setLocale: (l: Locale) => void
}

export const STAGE_PER_SPACE: PerSpaceSpec<StageStore, T.StageFurniture> = {
  pick: T.pickStageFurniture,
  factory: T.factoryStageFurniture,
  carry: (incoming, outgoing) =>
    T.carryStageFurniture(
      incoming,
      T.pickStageFurniture(outgoing),
      (id) => residencyLevelOf(panelRef(id)) === 'app',
    ),
}

export function viewport(): Viewport {
  return { w: window.innerWidth, h: window.innerHeight }
}

let buffer: P.StagePatch | null = null

function orchestrate<T>(fn: () => T): T {
  if (buffer) {
    return fn()
  }
  buffer = {}
  try {
    return fn()
  } finally {
    const patch = buffer
    buffer = null
    commitResidency(patch)
  }
}

function commitResidency(patch: P.StagePatch): void {
  const base = { ...useStageStore.getState(), ...patch } as StageState
  const next = projectionOf(base)
  if (Object.keys(patch).length === 0 && sameProjection(next, base)) return
  useStageStore.setState({ ...patch, ...next } as Partial<StageStore>)
}

export const stagePlacementDeps: P.PlacementDeps = {
  stage: () => (buffer ? ({ ...useStageStore.getState(), ...buffer } as StageState) : useStageStore.getState()),
  patchStage: (patch) => {
    if (buffer) Object.assign(buffer, patch)
    else useStageStore.setState(patch as Partial<StageStore>)
  },
  viewport,
}

function openMemoryFor(s: StageState, id: string) {
  return T.resolveOpen(s, id, findItem(id)?.defaultPlacement ?? { kind: 'float' })
}

function whereKindOfRef(id: string): SummonWhere['kind'] | null {
  const situation = summonSituationOfRef(
    useWorkbenchStore.getState().regions,
    useStageStore.getState(),
    id,
    { focusedOwner: null },
  )
  return situation.where?.kind ?? null
}

function isItemFull(id: string): boolean {
  const full = useWorkbenchStore.getState().full
  return full !== null && refId(full.ref) === refId(panelRef(id))
}

function land(id: string, outcome: P.PlacementOutcome): void {
  if (outcome?.kind === 'refused') {
    announceRefusal(outcome)
    return
  }
  if (outcome?.kind !== 'full') return
  useWorkbenchStore.getState().enterFull(panelRef(id))
}

const SIDE_NAME_KEY: Record<ShelfSide, 'drag.sideLeft' | 'drag.sideRight' | 'drag.sideBottom'> = {
  left: 'drag.sideLeft',
  right: 'drag.sideRight',
  bottom: 'drag.sideBottom',
}

function announceRefusal(outcome: { reason: 'shelf-budget'; side: ShelfSide }): void {
  announce(t('stage.shelfNoRoom', { side: t(SIDE_NAME_KEY[outcome.side]) }))
}

interface SummonTarget {
  open(): void
  activateSeat(): void
  frontFloat(): void
  sendKeyboard(scope: FocusScopeId | null): void
  hideAway(): void
}

function flashShelf(side: ShelfSide): void {
  useStageStore.setState((st) => ({ flashPinned: st.flashPinned + 1, flashSide: side }))
}

function applySummonAction(action: SummonAction, target: SummonTarget): void {
  switch (action.kind) {
    case 'open':
      target.open()
      return
    case 'reveal': {
      if (action.how === 'float-front') target.frontFloat()
      else target.activateSeat()
      if (action.side !== null) {
        if (action.how === 'shelf-expand') useStageStore.getState().toggleShelfCollapsed(action.side)
        flashShelf(action.side)
      }
      target.sendKeyboard(null)
      return
    }
    case 'focus':
      target.sendKeyboard(action.scope)
      return
    case 'hide':
      if (action.how === 'none') return
      if (action.how === 'shelf-collapse' && action.side !== null) {
        useStageStore.getState().toggleShelfCollapsed(action.side)
        return
      }
      target.hideAway()
      return
    case 'blocked':
      return
  }
}

function itemSummonTarget(id: string): SummonTarget {
  const placement = (): Placement => T.placementOf(useStageStore.getState(), id)
  return {
    open: () => {
      requestFocusOnOpen(id)
      const memory = openMemoryFor(useStageStore.getState(), id)
      land(id, orchestrate(() => P.openFromMemory(stagePlacementDeps, id, memory)))
    },
    activateSeat: () => {
      const at = placement()
      if (at.kind === 'edge') useStageStore.getState().activateShelfTab(at.side, id)
      if (at.kind === 'center') activateSeatOf(refId(panelRef(id)))
    },
    frontFloat: () => orchestrate(() => P.focusFloatIn(stagePlacementDeps, id)),
    sendKeyboard: (scope) => {
      const layer = scope ?? LAYER_SCOPE_OF[placement().kind]
      const owner = layer === 'leaf' ? refId(panelRef(id)) : id
      if (layer) activateScopeAfterCommit(layer, { owner, reason: 'open' })
    },
    hideAway: () => useStageStore.getState().closeItem(id),
  }
}

function activateSeatOf(id: ContentRefId): void {
  const seat = seatOfRefIn(useWorkbenchStore.getState().regions, id)
  if (seat) orchestrate(() => useWorkbenchStore.getState().activateTab(seat.leafId, seat.index))
}

function refSummonTarget(id: ContentRefId, seat: RefSeat | null, floatId: string | null): SummonTarget {
  return {
    open: () => {},
    activateSeat: () => {
      if (seat) orchestrate(() => useWorkbenchStore.getState().activateTab(seat.leafId, seat.index))
    },
    frontFloat: () => {
      if (floatId) useStageStore.getState().focusFloat(floatId)
    },
    sendKeyboard: () => activateScopeAfterCommit('leaf', { owner: id, reason: 'open' }),
    hideAway: () => {
      if (floatId) useStageStore.getState().closeFloat(floatId)
      else if (seat?.region === CENTER_REGION) useWorkbenchStore.getState().detachRef(id)
    },
  }
}

const PREFERRED_FLOATS = STAGE_ITEMS.flatMap((item) => (item.floatSize ? [{ id: item.id, size: item.floatSize }] : []))

function growPreferredFloats(ledger: StageStore['byWorkspace']): StageStore['byWorkspace'] {
  return Object.fromEntries(
    Object.entries(ledger).map(([spaceId, furniture]) => {
      const floats = { ...furniture.floats }
      const memory = { ...furniture.memory }
      for (const { id, size } of PREFERRED_FLOATS) {
        const live = floats[id]
        if (live) floats[id] = T.growUntouchedFloat(live, size)
        const kept = memory[id]
        if (kept?.kind === 'float' && kept.rect) memory[id] = { ...kept, rect: T.growUntouchedFloat(kept.rect, size) }
      }
      return [spaceId, { ...furniture, floats, memory }]
    }),
  )
}

export const useStageStore = create<StageStore>()(
  persist(
    (set, get) => {

      return {
      ...T.initialStageState,
      ...T.initialStageSettings,
      byWorkspace: {},
      items: STAGE_ITEMS,
      openAs: (id, placement) =>
        land(id, orchestrate(() => P.placeAs(stagePlacementDeps, id, placement))),
      placeRef: (ref, region, opts) => {
        const outcome = orchestrate(() => P.placeRefIn(stagePlacementDeps, ref, region, opts ?? {}))
        if (outcome?.kind === 'refused') announceRefusal(outcome)
      },
      showRefOnStage: (ref) => orchestrate(() => P.showRefOnStage(stagePlacementDeps, ref)),
      rememberPlacement: (id, placement) =>
        set((s) => {
          const before = s.memory[id]
          const next = placement.kind === before?.kind && placement.kind === 'float'
            ? before
            : T.completeMemory(s, placement)
          return { memory: { ...s.memory, [id]: next } }
        }),
      shelfHasRoom: (side) => {
        if (T.canNailShelf(get(), side, viewport())) return true
        announceRefusal({ reason: 'shelf-budget', side })
        return false
      },
      summonItem: (id, intent = 'toggle') => {
        if (isItemFull(id)) {
          if (intent !== 'reveal') useWorkbenchStore.getState().exitFullIfOpen()
          return
        }
        useWorkbenchStore.getState().exitFullIfOpen()
        const action = summonTransition(get(), id, {
          focusedOwner: focusTree.isOwnerActive(id) || focusTree.isOwnerActive(refId(panelRef(id))) ? id : null,
        }, intent)
        applySummonAction(action, itemSummonTarget(id))
      },
      summonRef: (ref, intent: SummonIntent = 'toggle') => {
        const id = refId(ref)
        const wb = useWorkbenchStore.getState()
        if (wb.full && refId(wb.full.ref) === id) {
          if (intent !== 'reveal') wb.exitFullIfOpen()
          return whereKindOfRef(id)
        }
        if (wb.full) wb.exitFullIfOpen()
        const situation = summonSituationOfRef(useWorkbenchStore.getState().regions, get(), id, {
          focusedOwner: focusTree.isOwnerActive(id) ? id : null,
        })
        const where = situation.where
        if (!where) return null
        const seat = seatOfRefIn(useWorkbenchStore.getState().regions, id)
        const action = summonFromSituation(situation, intent)
        if (action.kind === 'open') return null
        applySummonAction(action, refSummonTarget(id, seat, floatIdOfRegion(seat?.region ?? '')))
        return where.kind
      },
      closeItem: (id) => orchestrate(() => P.closeItem(stagePlacementDeps, id)),
      closeStage: () => orchestrate(() => P.closeStage(stagePlacementDeps)),
      escapeTopmost: (): boolean => {
        const target = T.escapeTargetOf(get(), useWorkbenchStore.getState().full !== null)
        if (target === null) return false
        if (target.kind === 'full') {
          useWorkbenchStore.getState().exitFull()
          return true
        }
        orchestrate(() =>
          {
          if (target.id === get().stageId) P.closeStage(stagePlacementDeps)
          else if (findItem(target.id)) P.closeItem(stagePlacementDeps, target.id)
          else P.closeFloat(stagePlacementDeps, target.id)
        })
        return true
      },
      floatWindowToEdge: (winId, side) => {
        land(winId, orchestrate(() => P.placeFloatIn(stagePlacementDeps, winId, side)))
      },
      focusFloat: (id) => orchestrate(() => P.focusFloatIn(stagePlacementDeps, id)),
      ensureFloatRect: (id) =>
        set((st) => {
          if (st.floats[id]) return st
          return { floats: { ...st.floats, [id]: T.freshFloatRect(st, viewport(), findItem(id)?.floatSize) } }
        }),
      moveFloat: (id, x, y) => set((s) => T.moveFloat(s, id, x, y, viewport())),
      resizeFloat: (id, rect) => set((s) => T.resizeFloat(s, id, rect, viewport())),
      reclampFloats: (vp) => set((s) => T.reclampAll(s, vp)),
      activateShelfTab: (side, id) => orchestrate(() => P.activateShelfTabIn(stagePlacementDeps, side, id)),
      toggleShelfCollapsed: (side) =>
        orchestrate(() => P.setShelfCollapsed(stagePlacementDeps, side, !get().shelves[side].collapsed)),
      revealRegion: (region) => orchestrate(() => P.revealRegionIn(stagePlacementDeps, region)),
      closeShelf: (side) => orchestrate(() => P.closeShelf(stagePlacementDeps, side)),
      shelfToFloat: (side) => orchestrate(() => P.placeShelfInFloat(stagePlacementDeps, side)),
      closeFloat: (id) => orchestrate(() => P.closeFloat(stagePlacementDeps, id)),
      setShelfThickness: (side, thickness) =>
        set((s) => T.setShelfThickness(s, side, thickness, viewport())),
      setLocale: (locale) => set({ locale }),
      }
    },
    {
      name: 'onething.stage',
      version: T.STAGE_PERSIST_VERSION,
      storage: createJSONStorage(() => localStorage),
      migrate: (persisted, version) =>
        T.migrateStagePersisted(persisted, version, stashLegacyStageResidency),
      merge: (persisted, current) => {
        const merged = { ...current, ...(persisted as Partial<StageStore>) }
        merged.byWorkspace = growPreferredFloats((merged.byWorkspace ?? {}) as StageStore['byWorkspace'])
        Object.assign(merged, spreadSpace(merged.byWorkspace, STAGE_PER_SPACE))
        const vp = typeof window === 'undefined' ? null : viewport()
        if (vp && vp.w > 0 && vp.h > 0) Object.assign(merged, T.reclampAll(merged, vp))
        return merged
      },
      partialize: (s) => ({
        locale: s.locale,
        byWorkspace: stashSpace(s, s.byWorkspace, STAGE_PER_SPACE),
      }),
    },
  ),
)

function projectionOf(base: StageState) {
  return projectResidency(useWorkbenchStore.getState().regions, base, {
    stageId: base.stageId,
  })
}

export function syncStageResidency(): void {
  if (buffer) return
  const state = useStageStore.getState()
  const next = projectionOf(state)
  if (sameProjection(next, state)) return
  useStageStore.setState(next)
}

let stopResidency: (() => void) | null = null

export function startStageResidency(): () => void {
  stopStageResidency()
  syncStageResidency()
  const stop = useWorkbenchStore.subscribe(syncStageResidency)
  stopResidency = stop
  return stopStageResidency
}

export function stopStageResidency(): void {
  stopResidency?.()
  stopResidency = null
}

if (import.meta.hot) {
  import.meta.hot.dispose(stopStageResidency)
}

export function startStage(): () => void {
  foldLegacyStageFurniture(nextLeafId)
  return startStageResidency()
}
