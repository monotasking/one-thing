import { backendHas, LEGACY_RPC, type BackendHas } from '../platform/backend-capabilities'
import type { OpenPlacement, StageEntryGroup, StageItemSpec } from './types'

export const SESSIONS_ITEM_ID = 'sessions'
export const NOTIFICATIONS_ITEM_ID = 'notifications'
export const PROVIDERS_ITEM_ID = 'providers'
export const SETTINGS_ITEM_ID = 'settings'
export const WORKSPACE_ITEM_ID = 'workspace'
export const TASKS_ITEM_ID = 'tasks'
export const BOARD_ITEM_ID = 'board'
export const APPS_ITEM_ID = 'apps'
export const VIEWER_ITEM_ID = 'viewer'

const LEFT: OpenPlacement = { kind: 'edge', side: 'left' }
const RIGHT: OpenPlacement = { kind: 'edge', side: 'right' }
const BOTTOM: OpenPlacement = { kind: 'edge', side: 'bottom' }
const CENTER: OpenPlacement = { kind: 'center' }
const FLOAT: OpenPlacement = { kind: 'float' }
const FULL: OpenPlacement = { kind: 'full' }
const LAYER: OpenPlacement = { kind: 'stage' }

export const STAGE_ITEMS: StageItemSpec[] = [
  { id: SESSIONS_ITEM_ID, titleKey: 'item.sessions', level: 'space', entry: 'apps', panel: 'tool', icon: 'MessagesSquare', defaultPlacement: LEFT, fillsShelf: 'left', requires: 'session' },
  { id: 'files', titleKey: 'item.dirs', level: 'space', entry: 'session', panel: 'tool', icon: 'FolderTree', defaultPlacement: LEFT, requires: 'workspace' },
  { id: 'diff', titleKey: 'item.diff', level: 'space', entry: 'session', panel: 'tool', icon: 'GitCompare', defaultPlacement: LEFT, requires: 'git' },
  { id: 'git', titleKey: 'item.git', level: 'space', entry: 'session', panel: 'tool', icon: 'GitBranch', defaultPlacement: BOTTOM, requires: 'git', nextOnly: true },
  { id: 'terminal', titleKey: 'item.terminal', level: 'space', entry: 'new', panel: 'content', icon: 'Terminal', defaultPlacement: BOTTOM, fillsShelf: 'bottom', requires: 'terminal' },
  { id: BOARD_ITEM_ID, titleKey: 'item.board', level: 'space', entry: 'session', panel: 'tool', icon: 'SquareKanban', defaultPlacement: RIGHT, requires: 'session', nextOnly: true },
  { id: 'browser', titleKey: 'item.browser', level: 'app', entry: 'new', panel: 'content', icon: 'Globe', defaultPlacement: CENTER },
  { id: TASKS_ITEM_ID, titleKey: 'item.tasks', level: 'space', entry: 'global', panel: 'tool', icon: 'Workflow', defaultPlacement: RIGHT, requires: 'job', nextOnly: true },
  { id: NOTIFICATIONS_ITEM_ID, titleKey: 'item.notifications', level: 'space', entry: 'global', panel: 'popover', icon: 'Bell', defaultPlacement: LAYER },
  { id: SETTINGS_ITEM_ID, titleKey: 'item.settings', level: 'app', entry: 'global', panel: 'dialog', icon: 'Settings', defaultPlacement: LAYER, dialogSize: { w: 980, h: 700 }, headerOver: true },
  { id: WORKSPACE_ITEM_ID, titleKey: 'item.workspace', level: 'app', entry: 'space', panel: 'dialog', icon: 'Layers', defaultPlacement: LAYER, dialogSize: { w: 656 }, requires: 'spaces' },
  { id: APPS_ITEM_ID, titleKey: 'item.apps', level: 'app', entry: 'space', icon: 'LayoutGrid', defaultPlacement: FULL },
  { id: 'search', titleKey: 'item.search', level: 'space', entry: 'apps', icon: 'Search', defaultPlacement: FLOAT, requires: LEGACY_RPC },
  { id: 'music', titleKey: 'item.music', level: 'space', entry: 'apps', icon: 'Music', defaultPlacement: FLOAT, requires: LEGACY_RPC },
  { id: 'todo', titleKey: 'item.todo', level: 'space', entry: 'apps', icon: 'ListChecks', defaultPlacement: FLOAT, requires: LEGACY_RPC },
  { id: 'memory', titleKey: 'item.memory', level: 'space', entry: 'apps', icon: 'Gauge', defaultPlacement: FLOAT, requires: LEGACY_RPC },
]

export function itemsOfEntry(entry: StageEntryGroup): StageItemSpec[] {
  return STAGE_ITEMS.filter((item) => item.entry === entry)
}

export function findItem(id: string | null): StageItemSpec | undefined {
  if (!id) return undefined
  return STAGE_ITEMS.find((i) => i.id === id)
}

export function fixedPlacementOf(id: string | null): OpenPlacement | null {
  const panel = findItem(id)?.panel
  return panel === 'dialog' || panel === 'popover' ? LAYER : null
}

export function itemAvailable(id: string, has: BackendHas = backendHas): boolean {
  const item = findItem(id)
  return has(item?.requires, item?.nextOnly)
}
