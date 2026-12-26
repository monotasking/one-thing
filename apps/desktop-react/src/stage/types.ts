import type { Locale, MessageKey } from '../i18n'

export type ShelfSide = 'left' | 'right' | 'bottom'

export type Placement =
  | { kind: 'closed' }
  | { kind: 'center' }
  | { kind: 'stage' }
  | { kind: 'float' }
  | { kind: 'edge'; side: ShelfSide }

export type StageForm = Placement['kind']

export type PlacementTarget = Placement | { kind: 'full' }

export type OpenPlacement = Exclude<PlacementTarget, { kind: 'closed' }>

export type PlacementMemory =
  | { kind: 'center' }
  | { kind: 'stage' }
  | { kind: 'float'; rect?: FloatRect }
  | { kind: 'full' }
  | { kind: 'edge'; side: ShelfSide; index: number }

export type StageEntryGroup = 'session' | 'global' | 'space' | 'apps' | 'new'

export type PanelKind = 'content' | 'tool' | 'dialog' | 'popover'

export interface StageItemSpec {
  id: string
  titleKey: MessageKey
  level: 'app' | 'space'
  entry: StageEntryGroup
  panel?: PanelKind
  icon: string
  defaultPlacement: OpenPlacement
  dialogSize?: { w: number; h?: number }
  fillsShelf?: ShelfSide
  requires?: string
  nextOnly?: true
  headerOver?: true
}

export interface FloatRect {
  x: number
  y: number
  w: number
  h: number
}

export interface Viewport {
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

export interface ShelfState {
  tabs?: string[]
  occupied?: boolean
  activeId?: string | null
  visible?: string[]
  thickness: number
  wantedThickness?: number
  collapsed: boolean
  collapsedBy?: 'budget'
}

export interface StageState {
  placements: Record<string, Placement>
  centerVisible: string[]
  stageId: string | null
  floats: Record<string, FloatRect>
  floatOrder: string[]
  shelves: Record<ShelfSide, ShelfState>
  shelfNailOrder: ShelfSide[]
  memory: Record<string, PlacementMemory>
  flashPinned: number
  flashSide: ShelfSide | null
}

export interface StageSettings {
  locale: Locale
}

export interface OpenPlacementChoice {
  key: string
  placement: OpenPlacement
  labelKey: MessageKey
  icon: string
}

export const OPEN_PLACEMENT_CHOICES: readonly OpenPlacementChoice[] = [
  { key: 'edge:left', placement: { kind: 'edge', side: 'left' }, labelKey: 'place.left', icon: 'PanelLeft' },
  { key: 'edge:right', placement: { kind: 'edge', side: 'right' }, labelKey: 'place.right', icon: 'PanelRight' },
  { key: 'edge:bottom', placement: { kind: 'edge', side: 'bottom' }, labelKey: 'place.bottom', icon: 'PanelBottom' },
  { key: 'center', placement: { kind: 'center' }, labelKey: 'place.center', icon: 'Square' },
  { key: 'float', placement: { kind: 'float' }, labelKey: 'place.float', icon: 'PictureInPicture2' },
  { key: 'stage', placement: { kind: 'stage' }, labelKey: 'place.stage', icon: 'AppWindow' },
  { key: 'full', placement: { kind: 'full' }, labelKey: 'place.full', icon: 'Maximize' },
]

export function placementKey(placement: OpenPlacement | PlacementMemory): string {
  return placement.kind === 'edge' ? `edge:${placement.side}` : placement.kind
}
