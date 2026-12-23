import type {
  FloatRect,
  OpenPlacement,
  Placement,
  PlacementMemory,
  Point,
  ShelfSide,
  ShelfState,
  SidebarState,
  StageForm,
  StageSettings,
  StageState,
  Viewport,
} from './types'
import { PROVIDERS_ITEM_ID, RETIRED_SESSIONS_ITEM_ID, VIEWER_ITEM_ID } from './items'
import { foldFlatIntoDefaultSpace } from '../workspace/per-space'
import type { PerSpaceState, SpaceLedger } from '../workspace/per-space'
import { DEFAULT_SPACE_ID } from '../workspace/types'

export const SHELF_MIN_THICKNESS = 240
export const SHELF_MAX_RATIO = 0.55
export const SHELF_DEFAULT_THICKNESS: Record<ShelfSide, number> = { left: 264, right: 320, bottom: 320 }

export const SIDEBAR_MIN_WIDTH = 220
export const SIDEBAR_MAX_WIDTH = 420
export const SIDEBAR_DEFAULT_WIDTH = 256
export const SIDEBAR_STRIP_WIDTH = 44

export const CENTER_MIN_W = 400
export const CENTER_MIN_H = 320

export const TOP_CHROME = 52

export const FLOAT_MIN_W = 280
export const FLOAT_MIN_H = 200
export const FLOAT_KEEP = 40
export const FLOAT_MARGIN = 16
export const FLOAT_DEFAULT_W = 640
export const FLOAT_DEFAULT_H = 480

export const FALLBACK_VIEWPORT: Viewport = { w: 1280, h: 800 }

export const SHELF_SIDES: ShelfSide[] = ['left', 'right', 'bottom']

export const SNAP_BAND = 24
export const TEAR_OFF_DISTANCE = 24

export const FLOAT_HEADER_H = 40

export const STAGE_PERSIST_VERSION = 12

const CLOSED: Placement = { kind: 'closed' }

function emptyShelf(side: ShelfSide): ShelfState {
  return { thickness: SHELF_DEFAULT_THICKNESS[side], collapsed: false }
}

export function emptyShelves(): Record<ShelfSide, ShelfState> {
  return { left: emptyShelf('left'), right: emptyShelf('right'), bottom: emptyShelf('bottom') }
}

export function initialSidebar(): SidebarState {
  return { width: SIDEBAR_DEFAULT_WIDTH, collapsed: false }
}

export const initialStageState: StageState = {
  placements: {},
  centerVisible: [],
  stageId: null,
  floats: {},
  floatOrder: [],
  shelves: emptyShelves(),
  shelfNailOrder: [],
  sidebar: initialSidebar(),
  memory: {},
  flashPinned: 0,
  flashSide: null,
}

const V6_FURNITURE_KEYS = ['placements', 'floats', 'floatOrder', 'shelves', 'memory'] as const

export const STAGE_FURNITURE_KEYS = [
  'floats',
  'floatOrder',
  'shelves',
  'memory',
] as const

export interface StageFurniture {
  floats: StageState['floats']
  floatOrder: StageState['floatOrder']
  shelves: StageState['shelves']
  memory: StageState['memory']
}

export function factoryStageFurniture(): StageFurniture {
  return {
    floats: {},
    floatOrder: [],
    shelves: emptyShelves(),
    memory: {},
  }
}

export function pickStageFurniture(state: StageState): StageFurniture {
  return {
    floats: state.floats,
    floatOrder: state.floatOrder,
    shelves: mapShelves(state.shelves, (shelf) => ({
      thickness: shelf.thickness,
      collapsed: shelf.collapsed,
    })),
    memory: state.memory,
  }
}

export function carryStageFurniture(
  incoming: StageFurniture,
  outgoing: StageFurniture,
  carried: (id: string) => boolean,
): StageFurniture {
  const movedIn = Object.keys(outgoing.floats).filter(carried)
  const movedMemory = Object.keys(outgoing.memory).filter(carried)
  const strippedFloats = Object.keys(incoming.floats).filter(carried)
  const strippedMemory = Object.keys(incoming.memory).filter(carried)
  const orderChanges =
    incoming.floatOrder.some(carried) || outgoing.floatOrder.some(carried)
  if (
    movedIn.length === 0 && movedMemory.length === 0
    && strippedFloats.length === 0 && strippedMemory.length === 0
    && !orderChanges
  ) return incoming

  const floats = { ...incoming.floats }
  for (const id of strippedFloats) delete floats[id]
  for (const id of movedIn) floats[id] = outgoing.floats[id]

  const memory = { ...incoming.memory }
  for (const id of strippedMemory) delete memory[id]
  for (const id of movedMemory) memory[id] = outgoing.memory[id]

  const floatOrder = incoming.floatOrder.filter((id) => !carried(id))
  for (const id of outgoing.floatOrder.filter(carried)) {
    const at = outgoing.floatOrder.indexOf(id)
    floatOrder.splice(Math.min(at, floatOrder.length), 0, id)
  }

  return { ...incoming, floats, memory, floatOrder }
}

function mapShelves(
  shelves: Record<ShelfSide, ShelfState>,
  fn: (shelf: ShelfState, side: ShelfSide) => ShelfState,
): Record<ShelfSide, ShelfState> {
  const out = {} as Record<ShelfSide, ShelfState>
  for (const side of SHELF_SIDES) out[side] = fn(shelves[side] ?? emptyShelf(side), side)
  return out
}

export const initialStageSettings: StageSettings = {
  locale: 'system',
}

export const EXCLUSIVE_FORMS: StageForm[] = ['stage']

export function placementOf(state: StageState, id: string): Placement {
  return state.placements[id] ?? CLOSED
}

export function formOf(state: StageState, id: string): StageForm {
  return formIn(state.placements, id)
}

export function formIn(placements: Record<string, Placement>, id: string): StageForm {
  return (placements[id] ?? CLOSED).kind
}

function idInForm(state: StageState, form: StageForm): string | null {
  for (const [id, p] of Object.entries(state.placements)) {
    if (p.kind === form) return id
  }
  return null
}

export function stageIdOf(state: StageState): string | null {
  return idInForm(state, 'stage')
}

export function isShelfTabVisible(shelf: ShelfState, id: string): boolean {
  if (shelf.collapsed) return false
  return shelf.visible ? shelf.visible.includes(id) : shelf.activeId === id
}

export function occluderOf(state: StageState, id: string): 'stage' | null {
  const placement = placementOf(state, id)
  if (placement.kind === 'closed') return null
  const stage = stageIdOf(state)
  if (stage !== null && stage !== id) return 'stage'
  return null
}

export function isItemVisible(state: StageState, id: string): boolean {
  const placement = placementOf(state, id)
  if (placement.kind === 'closed') return false
  if (occluderOf(state, id) !== null) return false
  if (placement.kind === 'center') return state.centerVisible.includes(id)
  if (placement.kind === 'float') {
    return state.floatOrder[state.floatOrder.length - 1] === id
  }
  if (placement.kind === 'edge') {
    return isShelfTabVisible(state.shelves[placement.side], id)
  }
  return true
}

export type EscapeTarget = { kind: 'full' } | { kind: 'item'; id: string }

export function escapeTargetOf(state: StageState, fullOpen: boolean): EscapeTarget | null {
  if (fullOpen) return { kind: 'full' }
  const id = stageIdOf(state) ?? (state.floatOrder[state.floatOrder.length - 1] ?? null)
  return id === null ? null : { kind: 'item', id }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

export function memoryOf(state: StageState, id: string): PlacementMemory | null {
  const p = placementOf(state, id)
  if (p.kind === 'closed') return null
  if (p.kind === 'stage' || p.kind === 'center') return p
  if (p.kind === 'float') {
    return { kind: 'float', rect: state.floats[id] }
  }
  const tabs = state.shelves[p.side].tabs ?? []
  const at = tabs.indexOf(id)
  return { kind: 'edge', side: p.side, index: at < 0 ? tabs.length : at }
}

function remember(state: StageState, id: string, m: PlacementMemory | null): StageState {
  if (!m) return state
  return { ...state, memory: { ...state.memory, [id]: m } }
}

export function completeMemory(state: StageState, placement: OpenPlacement): PlacementMemory {
  if (placement.kind === 'float') return { kind: 'float' }
  if (placement.kind === 'edge') {
    return { kind: 'edge', side: placement.side, index: (state.shelves[placement.side].tabs ?? []).length }
  }
  return placement
}

export function resolveOpen(state: StageState, id: string, itemDefault: OpenPlacement): PlacementMemory {
  return state.memory[id] ?? completeMemory(state, itemDefault)
}

function clampFloatSize(rect: FloatRect, viewport: Viewport): { w: number; h: number } {
  return {
    w: clamp(Math.round(rect.w), FLOAT_MIN_W, viewport.w - 2 * FLOAT_MARGIN),
    h: clamp(Math.round(rect.h), FLOAT_MIN_H, viewport.h - TOP_CHROME - FLOAT_MARGIN),
  }
}

export function clampFloatRect(rect: FloatRect, viewport: Viewport): FloatRect {
  const { w, h } = clampFloatSize(rect, viewport)
  return {
    w,
    h,
    x: clamp(Math.round(rect.x), FLOAT_KEEP - w, viewport.w - FLOAT_KEEP),
    y: clamp(Math.round(rect.y), TOP_CHROME, viewport.h - FLOAT_KEEP),
  }
}

export function fitFloatRect(rect: FloatRect, viewport: Viewport): FloatRect {
  const { w, h } = clampFloatSize(rect, viewport)
  const keep = clampFloatRect(rect, viewport)
  return {
    w,
    h,
    x: fitFloatAxis(Math.round(rect.x), w, viewport.w, keep.x),
    y: fitFloatAxis(Math.round(rect.y), h, viewport.h, keep.y, TOP_CHROME),
  }
}

function fitFloatAxis(
  pos: number,
  size: number,
  extent: number,
  fallback: number,
  min: number = FLOAT_MARGIN,
): number {
  const inside = extent - FLOAT_MARGIN - size
  return inside >= min ? clamp(pos, min, inside) : fallback
}

export function centerRectOf(
  state: Pick<StageState, 'shelves'> & Partial<Pick<StageState, 'sidebar'>>,
  viewport: Viewport,
): Rect {
  const left = sidebarExtentOf(state.sidebar) + shelfExtentOf(state.shelves.left)
  const right = shelfExtentOf(state.shelves.right)
  const bottom = shelfExtentOf(state.shelves.bottom)
  const topEdge = viewport.h - usableExtent('bottom', viewport)
  return {
    left,
    top: topEdge,
    right: Math.max(left, viewport.w - right),
    bottom: Math.max(topEdge, viewport.h - bottom),
  }
}

export const FLOAT_CASCADE_STEP = 28

function floatRectAt(
  viewport: Viewport,
  center: Rect,
  cascade: number,
): FloatRect {
  const centerW = Math.max(0, center.right - center.left)
  const centerH = Math.max(0, center.bottom - center.top)
  const wantW = FLOAT_DEFAULT_W
  const wantH = FLOAT_DEFAULT_H
  const roomW = centerW > 0 ? Math.min(centerW, viewport.w) : viewport.w
  const roomH = centerH > 0 ? Math.min(centerH, viewport.h) : viewport.h
  const size = clampFloatSize(
    { x: 0, y: 0, w: Math.min(wantW, roomW), h: Math.min(wantH, roomH) },
    viewport,
  )
  const { w, h } = size
  const anchorX = Math.max(center.left, Math.round(center.left + (roomW - w) / 2))
  const anchorY = Math.max(center.top, Math.round(center.top + (roomH - h) / 2))
  const stepsX = Math.floor(Math.max(0, center.right - anchorX - w) / FLOAT_CASCADE_STEP)
  const stepsY = Math.floor(Math.max(0, center.bottom - anchorY - h) / FLOAT_CASCADE_STEP)
  const steps = Math.max(0, Math.min(stepsX, stepsY))
  const at = steps === 0 ? 0 : Math.max(0, Math.trunc(cascade)) % (steps + 1)
  return clampFloatRect(
    { w, h, x: anchorX + at * FLOAT_CASCADE_STEP, y: anchorY + at * FLOAT_CASCADE_STEP },
    viewport,
  )
}

export function floatSpawnContext(
  state: Pick<StageState, 'shelves' | 'floatOrder'>,
  viewport: Viewport,
): { center: Rect; cascade: number } {
  return { center: viewportRect(viewport), cascade: state.floatOrder.length }
}

function viewportRect(viewport: Viewport): Rect {
  return { left: 0, top: 0, right: viewport.w, bottom: viewport.h }
}

export function freshFloatRect(
  state: Pick<StageState, 'shelves' | 'floatOrder'>,
  viewport: Viewport,
): FloatRect {
  const ctx = floatSpawnContext(state, viewport)
  return floatRectAt(viewport, ctx.center, ctx.cascade)
}

export function defaultFloatRect(viewport: Viewport): FloatRect {
  return floatRectAt(viewport, { left: 0, top: 0, right: viewport.w, bottom: viewport.h }, 0)
}

export function reclampAll<S extends StageState & Partial<PerSpaceState<StageFurniture>>>(
  state: S,
  viewport: Viewport,
): S {
  const live = reclampShelves(reclampFloatGeometry(state, viewport), viewport)
  const ledger = state.byWorkspace
  if (!ledger) return live
  let nextLedger: SpaceLedger<StageFurniture> | null = null
  for (const [spaceId, furniture] of Object.entries(ledger)) {
    const reclamped = reclampFloatGeometry(furniture, viewport)
    if (reclamped === furniture) continue
    nextLedger ??= { ...ledger }
    nextLedger[spaceId] = reclamped
  }
  if (!nextLedger) return live
  return { ...live, byWorkspace: nextLedger }
}

function reclampFloatGeometry<T extends Pick<StageState, 'floats' | 'memory'>>(
  source: T,
  viewport: Viewport,
): T {
  const floats = reclampFloatMap(source.floats, source.memory, viewport)
  if (floats === source.floats) return source
  return { ...source, floats }
}

function reclampFloatMap(
  floats: StageState['floats'],
  memory: StageState['memory'],
  viewport: Viewport,
): StageState['floats'] {
  let next: StageState['floats'] | null = null
  for (const [id, rect] of Object.entries(floats)) {
    const remembered = memory[id]
    const source = (remembered?.kind === 'float' ? remembered.rect : undefined) ?? rect
    const clamped = fitFloatRect(source, viewport)
    if (sameRect(clamped, rect)) continue
    next ??= { ...floats }
    next[id] = clamped
  }
  return next ?? floats
}

function sameRect(a: FloatRect, b: FloatRect): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

export type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export function resizeFrom(rect: FloatRect, dir: ResizeDir, dx: number, dy: number): FloatRect {
  let { x, y, w, h } = rect
  if (dir.includes('e')) w = Math.max(FLOAT_MIN_W, rect.w + dx)
  if (dir.includes('s')) h = Math.max(FLOAT_MIN_H, rect.h + dy)
  if (dir.includes('w')) {
    w = Math.max(FLOAT_MIN_W, rect.w - dx)
    x = rect.x + rect.w - w
  }
  if (dir.includes('n')) {
    h = Math.max(FLOAT_MIN_H, rect.h - dy)
    if (rect.y + rect.h - h < TOP_CHROME) h = Math.max(FLOAT_MIN_H, rect.y + rect.h - TOP_CHROME)
    y = rect.y + rect.h - h
  }
  return { x, y, w, h }
}

export function focusFloat(state: StageState, id: string): StageState {
  const order = state.floatOrder
  const at = order.indexOf(id)
  if (at < 0 || at === order.length - 1) return state
  return { ...state, floatOrder: [...order.filter((x) => x !== id), id] }
}

function withFloatRect(state: StageState, id: string, rect: FloatRect): StageState {
  const next = { ...state, floats: { ...state.floats, [id]: rect } }
  if (placementOf(state, id).kind !== 'float') return next
  return remember(next, id, { kind: 'float', rect })
}

export function moveFloat(
  state: StageState,
  id: string,
  x: number,
  y: number,
  viewport: Viewport = FALLBACK_VIEWPORT,
): StageState {
  const rect = state.floats[id]
  if (!rect) return state
  return withFloatRect(state, id, clampFloatRect({ ...rect, x, y }, viewport))
}

export function resizeFloat(
  state: StageState,
  id: string,
  rect: FloatRect,
  viewport: Viewport = FALLBACK_VIEWPORT,
): StageState {
  if (!state.floats[id]) return state
  return withFloatRect(state, id, clampFloatRect(rect, viewport))
}

function setShelfCollapsed(state: StageState, side: ShelfSide, collapsed: boolean): StageState {
  const shelf = state.shelves[side]
  if (shelf.collapsed === collapsed && shelf.collapsedBy === undefined) return state
  return {
    ...state,
    shelves: { ...state.shelves, [side]: { ...shelf, collapsed, collapsedBy: undefined } },
  }
}

export function toggleShelfCollapsed(state: StageState, side: ShelfSide): StageState {
  return setShelfCollapsed(state, side, !state.shelves[side].collapsed)
}

export function shelfViewportExtent(side: ShelfSide, viewport: Viewport): number {
  return side === 'left' || side === 'right' ? viewport.w : viewport.h
}

export const OPPOSITE_SHELF: Record<ShelfSide, ShelfSide | null> = {
  left: 'right',
  right: 'left',
  bottom: null,
}

export function centerMinOn(side: ShelfSide): number {
  return side === 'left' || side === 'right' ? CENTER_MIN_W : CENTER_MIN_H
}

export function usableExtent(
  side: ShelfSide,
  viewport: Viewport,
  sidebar?: SidebarState,
): number {
  return side === 'bottom' ? viewport.h - TOP_CHROME : viewport.w - sidebarExtentOf(sidebar)
}

export function sidebarExtentOf(sidebar: SidebarState | undefined): number {
  if (!sidebar) return 0
  return sidebar.collapsed ? SIDEBAR_STRIP_WIDTH : sidebar.width
}

export function clampSidebarWidth(
  width: number,
  viewport: Viewport,
  shelves?: StageState['shelves'],
): number {
  const taken = shelves ? shelfExtentOf(shelves.left) + shelfExtentOf(shelves.right) : 0
  const room = Math.min(SIDEBAR_MAX_WIDTH, viewport.w - CENTER_MIN_W - taken)
  return clamp(Math.round(width), SIDEBAR_MIN_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, room))
}

export function reclampSidebar(sidebar: SidebarState, viewport: Viewport): SidebarState {
  const fits = viewport.w - SIDEBAR_MIN_WIDTH >= CENTER_MIN_W
  if (!fits) {
    return sidebar.collapsed ? sidebar : { ...sidebar, collapsed: true, collapsedBy: 'budget' }
  }
  const collapsed = sidebar.collapsed && sidebar.collapsedBy !== 'budget'
  const wanted = sidebar.wantedWidth ?? sidebar.width
  const width = clampSidebarWidth(wanted, viewport)
  const wantedWidth = width === wanted ? undefined : wanted
  if (width === sidebar.width && collapsed === sidebar.collapsed && wantedWidth === sidebar.wantedWidth) return sidebar
  return { width, collapsed, ...(wantedWidth === undefined ? {} : { wantedWidth }) }
}

export function shelfExtentOf(shelf: ShelfState): number {
  if (!shelfOccupied(shelf) || shelf.collapsed) return 0
  return shelf.thickness
}

function shelfOccupied(shelf: ShelfState): boolean {
  return shelf.occupied ?? (shelf.tabs ?? []).length > 0
}

export function shelfThicknessBudget(
  state: Pick<StageState, 'shelves'> & Partial<Pick<StageState, 'sidebar'>>,
  side: ShelfSide,
  viewport: Viewport,
): number {
  const oppositeSide = OPPOSITE_SHELF[side]
  const opposite = oppositeSide ? state.shelves[oppositeSide] : undefined
  return (
    usableExtent(side, viewport, state.sidebar) -
    centerMinOn(side) -
    (opposite ? shelfExtentOf(opposite) : 0)
  )
}

export function shelfFitsBudget(budget: number): boolean {
  return budget >= SHELF_MIN_THICKNESS
}

export function canNailShelf(
  state: Pick<StageState, 'shelves'> & Partial<Pick<StageState, 'sidebar'>>,
  side: ShelfSide,
  viewport: Viewport,
): boolean {
  if ((state.shelves[side]?.tabs ?? []).length > 0) return true
  return shelfFitsBudget(shelfThicknessBudget(state, side, viewport))
}

export function clampShelfThickness(
  thickness: number,
  viewportExtent: number,
  budget: number = Number.POSITIVE_INFINITY,
): number {
  const ceiling = Math.min(Math.round(viewportExtent * SHELF_MAX_RATIO), Math.round(budget))
  return clamp(Math.round(thickness), SHELF_MIN_THICKNESS, Math.max(SHELF_MIN_THICKNESS, ceiling))
}

export function thicknessFromPointer(side: ShelfSide, pointer: Point, outerEdge: number): number {
  if (side === 'left') return pointer.x - outerEdge
  if (side === 'right') return outerEdge - pointer.x
  return outerEdge - pointer.y
}

export function setShelfThickness(
  state: StageState,
  side: ShelfSide,
  thickness: number,
  viewport: Viewport,
): StageState {
  const shelf = state.shelves[side]
  const next = clampShelfThickness(
    thickness,
    shelfViewportExtent(side, viewport),
    shelfThicknessBudget(state, side, viewport),
  )
  if (next === shelf.thickness && shelf.wantedThickness === undefined) return state
  return {
    ...state,
    shelves: { ...state.shelves, [side]: { ...shelf, thickness: next, wantedThickness: undefined } },
  }
}

function fitShelfThickness(shelf: ShelfState, side: ShelfSide, viewport: Viewport, budget: number): ShelfState {
  const wanted = shelf.wantedThickness ?? shelf.thickness
  const thickness = clampShelfThickness(wanted, shelfViewportExtent(side, viewport), budget)
  const wantedThickness = thickness === wanted ? undefined : wanted
  if (thickness === shelf.thickness && wantedThickness === shelf.wantedThickness) return shelf
  return { ...shelf, thickness, wantedThickness }
}

export function reclampShelves<S extends StageState>(source: S, viewport: Viewport): S {
  const sidebar = source.sidebar ? reclampSidebar(source.sidebar, viewport) : source.sidebar
  const state = sidebar === source.sidebar ? source : { ...source, sidebar }
  const byNail = [...SHELF_SIDES].sort((a, b) => nailRank(state, a) - nailRank(state, b))
  let shelves: Record<ShelfSide, ShelfState> | null = null
  const read = (side: ShelfSide): ShelfState => (shelves ?? state.shelves)[side]
  const write = (side: ShelfSide, next: ShelfState): void => {
    shelves ??= { ...state.shelves }
    shelves[side] = next
  }
  for (const side of byNail) {
    const shelf = read(side)
    if (!shelf.collapsed || shelf.collapsedBy !== 'budget' || !shelfOccupied(shelf)) continue
    const budget = shelfThicknessBudget({ shelves: shelves ?? state.shelves, sidebar }, side, viewport)
    if (!shelfFitsBudget(budget)) continue
    write(side, { ...fitShelfThickness(shelf, side, viewport, budget), collapsed: false, collapsedBy: undefined })
  }
  for (const side of [...byNail].reverse()) {
    const shelf = read(side)
    if (!shelfOccupied(shelf)) continue
    const budget = shelfThicknessBudget({ shelves: shelves ?? state.shelves, sidebar }, side, viewport)
    if (!shelfFitsBudget(budget)) {
      if (shelf.collapsed) continue
      write(side, { ...shelf, collapsed: true, collapsedBy: 'budget' })
      continue
    }
    const next = fitShelfThickness(shelf, side, viewport, budget)
    if (next !== shelf) write(side, next)
  }
  return shelves ? { ...state, shelves } : state
}

function nailRank(state: StageState, side: ShelfSide): number {
  return state.shelfNailOrder?.indexOf(side) ?? -1
}

const EDGE_DISTANCE: Record<ShelfSide, (p: Point, v: Viewport, leftInset: number) => number> = {
  left: (p, _v, leftInset) => p.x - leftInset,
  right: (p, v) => v.w - p.x,
  bottom: (p, v) => v.h - p.y,
}

export function snapSideAt(
  pointer: Point,
  viewport: Viewport,
  band: number | ((side: ShelfSide) => number) = SNAP_BAND,
  leftInset = 0,
): ShelfSide | null {
  let best: ShelfSide | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const side of SHELF_SIDES) {
    const width = typeof band === 'number' ? band : band(side)
    if (width <= 0) continue
    const raw = EDGE_DISTANCE[side](pointer, viewport, leftInset)
    if (raw > width) continue
    const d = raw / width
    if (d < bestDistance) {
      best = side
      bestDistance = d
    }
  }
  return best
}

export function tearOffDistance(side: ShelfSide, pointer: Point, innerEdge: number): number {
  if (side === 'right') return innerEdge - pointer.x
  if (side === 'left') return pointer.x - innerEdge
  return innerEdge - pointer.y
}

export function shouldTearOff(
  side: ShelfSide,
  pointer: Point,
  innerEdge: number,
  threshold: number = TEAR_OFF_DISTANCE,
): boolean {
  return tearOffDistance(side, pointer, innerEdge) > threshold
}

export function floatRectForGrab(
  pointer: Point,
  size: { w: number; h: number },
  viewport: Viewport,
  headerHeight: number = FLOAT_HEADER_H,
): FloatRect {
  return clampFloatRect(
    { w: size.w, h: size.h, x: pointer.x - size.w / 2, y: pointer.y - headerHeight / 2 },
    viewport,
  )
}

export interface Rect { left: number; right: number; top: number; bottom: number }

export function migrateStagePersisted(
  persisted: unknown,
  version: number,
  onResidency?: (spaceId: string | null, furniture: Record<string, unknown>) => void,
): unknown {
  if (version >= STAGE_PERSIST_VERSION) return persisted
  if (!persisted || typeof persisted !== 'object') return persisted
  let out = persisted as Record<string, unknown>
  if (version < 1) {
    const { pinnedId, ...rest } = out
    out = typeof pinnedId === 'string' ? { ...rest, pinned: [pinnedId], activePinnedId: pinnedId } : rest
  }
  if (version < 2) {
    out = {
      pinnedCollapsed: false,
      ...out,
    }
  }
  if (version < 3) {
    const { pinned, activePinnedId, pinnedWidth, pinnedCollapsed, ...rest } = out
    const tabs = Array.isArray(pinned) ? pinned.filter((x): x is string => typeof x === 'string') : []
    const placements: Record<string, Placement> = {}
    for (const id of tabs) placements[id] = { kind: 'edge', side: 'right' }
    const shelves = emptyShelves()
    shelves.right = {
      tabs,
      activeId: typeof activePinnedId === 'string' && tabs.includes(activePinnedId) ? activePinnedId : (tabs[tabs.length - 1] ?? null),
      thickness: typeof pinnedWidth === 'number' ? pinnedWidth : SHELF_DEFAULT_THICKNESS.right,
      collapsed: pinnedCollapsed === true,
    }
    out = { ...rest, placements, floats: {}, floatOrder: [], shelves }
  }
  if (version < 4) {
    const { openOverrides: _retired, ...rest } = out
    out = { ...rest, memory: {} }
  }
  if (version < 6) {
    out = foldFlatIntoDefaultSpace(out, V6_FURNITURE_KEYS, DEFAULT_SPACE_ID) as Record<string, unknown>
  }
  if (version < 8) {
    out = stripRetiredItem(out, VIEWER_ITEM_ID)
  }
  if (version < 9) {
    const ledger = out.byWorkspace
    if (ledger && typeof ledger === 'object') {
      let changed = false
      const next: Record<string, unknown> = {}
      for (const [spaceId, furniture] of Object.entries(ledger as Record<string, unknown>)) {
        if (furniture && typeof furniture === 'object') {
          onResidency?.(spaceId, furniture as Record<string, unknown>)
        }
        const stripped = stripResidencyFurniture(furniture)
        if (stripped !== furniture) changed = true
        next[spaceId] = stripped
      }
      if (changed) out = { ...out, byWorkspace: next }
    }
    onResidency?.(null, out)
    out = stripResidencyFurniture(out) as Record<string, unknown>
  }
  if (version < 11) {
    out = stripRetiredItem(out, PROVIDERS_ITEM_ID)
  }
  if (version < 12) out = retireDock(out)
  return out
}

function stripRetiredItem(archive: Record<string, unknown>, id: string): Record<string, unknown> {
  return mapFurniture(archive, (furniture) => stripItemFurniture(furniture, id))
}

function mapFurniture(
  archive: Record<string, unknown>,
  change: (furniture: unknown) => unknown,
): Record<string, unknown> {
  const ledger = archive.byWorkspace
  let out = archive
  if (ledger && typeof ledger === 'object') {
    const entries = Object.entries(ledger as Record<string, unknown>)
    const next = entries.map(([spaceId, furniture]) => [spaceId, change(furniture)] as const)
    if (next.some(([, furniture], at) => furniture !== entries[at][1])) {
      out = { ...archive, byWorkspace: Object.fromEntries(next) }
    }
  }
  return change(out) as Record<string, unknown>
}

const DOCK_ERA_KEYS = [
  'dockDisplay',
  'dockEdge',
  'dockAlign',
  'dockSize',
  'dockMagnify',
  'dockMagnifyLevel',
  'dockRunningDot',
  'hiddenItems',
  'shelfRail',
  'shelfTabFace',
  'paneTabFace',
  'defaultOpen',
] as const

function retireDock(archive: Record<string, unknown>): Record<string, unknown> {
  const sidebar = sidebarFromLeftShelf(archive)
  const out = stripRetiredItem(mapFurniture(archive, withFreshPlaces), RETIRED_SESSIONS_ITEM_ID)
  const next: Record<string, unknown> = { ...out, sidebar }
  for (const key of DOCK_ERA_KEYS) delete next[key]
  return next
}

function sidebarFromLeftShelf(archive: Record<string, unknown>): SidebarState {
  const spaces = archive.byWorkspace
  const first = spaces && typeof spaces === 'object'
    ? ((spaces as Record<string, unknown>)[DEFAULT_SPACE_ID] ?? Object.values(spaces)[0])
    : archive
  const left = (first as { shelves?: { left?: Partial<ShelfState> } } | undefined)?.shelves?.left
  return sidebarFrom({ width: left?.thickness, collapsed: left?.collapsed })
}

export function sidebarFrom(value: unknown): SidebarState {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<SidebarState>
  const width = typeof raw.width === 'number' && Number.isFinite(raw.width) ? raw.width : SIDEBAR_DEFAULT_WIDTH
  return {
    width: clamp(Math.round(width), SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH),
    collapsed: raw.collapsed === true,
  }
}

function withFreshPlaces(furniture: unknown): unknown {
  if (!furniture || typeof furniture !== 'object') return furniture
  const source = furniture as { shelves?: Record<string, unknown>; memory?: unknown }
  const out: Record<string, unknown> = { ...source }
  if (source.memory && typeof source.memory === 'object') out.memory = {}
  if (source.shelves && typeof source.shelves === 'object') {
    out.shelves = { ...source.shelves, left: emptyShelf('left') }
  }
  return out
}

export function stripResidencyFurniture(furniture: unknown): unknown {
  if (!furniture || typeof furniture !== 'object') return furniture
  const source = furniture as Record<string, unknown>
  let touched = false
  const f: Record<string, unknown> = { ...source }
  if ('placements' in f) {
    delete f.placements
    touched = true
  }
  const shelves = f.shelves
  if (shelves && typeof shelves === 'object') {
    let shelvesTouched = false
    const nextShelves: Record<string, unknown> = {}
    for (const [side, shelf] of Object.entries(shelves as Record<string, unknown>)) {
      if (!shelf || typeof shelf !== 'object') {
        nextShelves[side] = shelf
        continue
      }
      const one = { ...(shelf as Record<string, unknown>) }
      const had = 'tabs' in one || 'activeId' in one
      delete one.tabs
      delete one.activeId
      nextShelves[side] = had ? one : shelf
      if (had) shelvesTouched = true
    }
    if (shelvesTouched) {
      f.shelves = nextShelves
      touched = true
    }
  }
  return touched ? f : source
}

function stripItemFurniture(furniture: unknown, id: string): unknown {
  if (!furniture || typeof furniture !== 'object') return furniture
  const source = furniture as Record<string, unknown>
  const f: Record<string, unknown> = { ...source }
  let touched = false
  for (const key of ['placements', 'floats', 'memory'] as const) {
    const table = f[key]
    if (table && typeof table === 'object' && id in (table as object)) {
      const next = { ...(table as Record<string, unknown>) }
      delete next[id]
      f[key] = next
      touched = true
    }
  }
  const nextOrder = withoutItemId(f.floatOrder, id)
  if (nextOrder !== f.floatOrder) {
    f.floatOrder = nextOrder
    touched = true
  }
  const shelves = f.shelves
  if (shelves && typeof shelves === 'object') {
    let shelvesTouched = false
    const nextShelves: Record<string, unknown> = {}
    for (const [side, shelf] of Object.entries(shelves as Record<string, unknown>)) {
      if (!shelf || typeof shelf !== 'object') {
        nextShelves[side] = shelf
        continue
      }
      const one = { ...(shelf as Record<string, unknown>) }
      const nextTabs = withoutItemId(one.tabs, id)
      if (nextTabs !== one.tabs) {
        one.tabs = nextTabs
        shelvesTouched = true
      }
      if (one.activeId === id) {
        const tabs = Array.isArray(one.tabs) ? (one.tabs as string[]) : []
        one.activeId = tabs[tabs.length - 1] ?? null
        shelvesTouched = true
      }
      nextShelves[side] = shelvesTouched ? one : shelf
    }
    if (shelvesTouched) {
      f.shelves = nextShelves
      touched = true
    }
  }
  return touched ? f : source
}

function withoutItemId(list: unknown, id: string): unknown {
  if (!Array.isArray(list)) return list
  if (!list.includes(id)) return list
  return list.filter((one) => one !== id)
}
