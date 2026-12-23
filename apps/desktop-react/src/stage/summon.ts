import { isItemVisible, occluderOf, placementOf, stageIdOf } from './transitions'
import { placementOfRegion, floatIdOfRegion } from './residency'
import { panelRef } from './panel-ref'
import { seatOfRefIn } from '../workbench/tree'
import { refId } from '../workbench/kinds'
import type { FocusScopeId } from '../focus/types'
import type { ContentRefId } from '../workbench/kinds'
import type { PaneNode } from '../workbench/tree'
import type { Placement, ShelfSide, StageState } from './types'

export const LAYER_SCOPE_OF: Record<Placement['kind'], FocusScopeId | null> = {
  closed: null,
  center: 'leaf',
  stage: 'stage-layer',
  float: 'float-layer',
  edge: 'shelf-layer',
}

let openRequest: string | null = null

export function requestFocusOnOpen(itemId: string): void {
  openRequest = itemId
}

export function peekOpenRequest(): string | null {
  return openRequest
}

export function takeOpenRequest(): string | null {
  const at = openRequest
  openRequest = null
  return at
}

export type SummonRevealHow =
  | 'shelf-tab'
  | 'shelf-expand'
  | 'float-front'
  | 'tab-activate'

export type SummonHideHow =
  | 'shelf-collapse'
  | 'close'
  | 'none'

export type SummonAction =
  | { kind: 'open' }
  | { kind: 'reveal'; how: SummonRevealHow; side: ShelfSide | null }
  | { kind: 'focus'; scope: FocusScopeId }
  | { kind: 'hide'; how: SummonHideHow; side: ShelfSide | null }
  | { kind: 'blocked'; by: 'stage' }

export interface SummonSituation {
  where: SummonWhere | null
  visible: boolean
  occludedBy: 'stage' | null
  focused: boolean
}

export type SummonIntent = 'toggle' | 'reveal' | 'press'

export type SummonWhere =
  | { kind: 'edge'; side: ShelfSide; collapsed: boolean }
  | { kind: 'float' }
  | { kind: 'stage' }
  | { kind: 'center' }

export interface SummonFocus {
  focusedOwner: string | null
}

const SCOPE_OF_WHERE: Record<SummonWhere['kind'], FocusScopeId> = {
  edge: 'shelf-layer',
  float: 'float-layer',
  stage: 'stage-layer',
  center: 'leaf',
}

export function summonFromSituation(
  s: SummonSituation,
  intent: SummonIntent = 'toggle',
): SummonAction {
  if (!s.where) return { kind: 'open' }

  if (!s.visible) {
    if (s.occludedBy) return { kind: 'blocked', by: s.occludedBy }
    if (s.where.kind === 'float') {
      return intent === 'press'
        ? { kind: 'hide', how: 'close', side: null }
        : { kind: 'reveal', how: 'float-front', side: null }
    }
    if (s.where.kind === 'center') return { kind: 'reveal', how: 'tab-activate', side: null }
    if (s.where.kind === 'edge') {
      const how: SummonRevealHow = s.where.collapsed ? 'shelf-expand' : 'shelf-tab'
      return { kind: 'reveal', how, side: s.where.side }
    }
    return { kind: 'blocked', by: 'stage' }
  }

  if (!s.focused && intent !== 'press') return { kind: 'focus', scope: SCOPE_OF_WHERE[s.where.kind] }

  if (intent === 'reveal') return { kind: 'hide', how: 'none', side: null }
  if (s.where.kind === 'edge') {
    return { kind: 'hide', how: 'shelf-collapse', side: s.where.side }
  }
  if (s.where.kind === 'center' && intent !== 'press') return { kind: 'hide', how: 'none', side: null }
  return { kind: 'hide', how: 'close', side: null }
}

export const showsOnScreen = (s: SummonSituation): boolean =>
  s.visible || (s.where?.kind === 'float' && s.occludedBy === null)

export function summonSituationOfItem(
  state: StageState,
  itemId: string,
  focus: SummonFocus,
): SummonSituation {
  const placement = placementOf(state, itemId)
  const where: SummonWhere | null =
    placement.kind === 'closed'
      ? null
      : placement.kind === 'edge'
        ? {
            kind: 'edge',
            side: placement.side,
            collapsed: state.shelves[placement.side].collapsed,
          }
        : { kind: placement.kind }
  return {
    where,
    visible: isItemVisible(state, itemId),
    occludedBy: occluderOf(state, itemId),
    focused: focus.focusedOwner !== null && (focus.focusedOwner === itemId || focus.focusedOwner === refId(panelRef(itemId))),
  }
}

export function summonSituationOfRef(
  regions: Readonly<Record<string, PaneNode>>,
  stage: StageState,
  id: ContentRefId,
  focus: SummonFocus,
): SummonSituation {
  const seat = seatOfRefIn(regions, id)
  if (!seat) return { where: null, visible: false, occludedBy: null, focused: false }
  const placement = placementOfRegion(seat.region)
  const where: SummonWhere =
    placement?.kind === 'edge'
      ? {
          kind: 'edge',
          side: placement.side,
          collapsed: stage.shelves[placement.side].collapsed,
        }
      : placement?.kind === 'float'
        ? { kind: 'float' }
        : { kind: 'center' }
  const floatId = floatIdOfRegion(seat.region)
  const topFloat = stage.floatOrder[stage.floatOrder.length - 1] ?? null
  const onTop = floatId === null || floatId === topFloat
  const shelfOpen = where.kind !== 'edge' || !where.collapsed
  const stageId = stageIdOf(stage)
  const occludedBy: 'stage' | null =
    stageId !== null && stageId !== id && refId(panelRef(stageId)) !== id ? 'stage' : null
  return {
    where,
    visible: occludedBy === null && seat.active && shelfOpen && onTop,
    occludedBy,
    focused: focus.focusedOwner === id,
  }
}

export function summonTransition(
  state: StageState,
  itemId: string,
  focus: SummonFocus,
  intent: SummonIntent = 'toggle',
): SummonAction {
  return summonFromSituation(summonSituationOfItem(state, itemId, focus), intent)
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    openRequest = null
  })
}
