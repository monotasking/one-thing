import type { MessageKey } from '../i18n'
import type { KeymapCommand } from './types'

export type KeymapGroup = 'panels' | 'window' | 'tabs' | 'content' | 'browser' | 'changes'

export const KEYMAP_GROUPS: ReadonlyArray<{ id: KeymapGroup; labelKey: MessageKey }> = [
  { id: 'panels', labelKey: 'keymap.groupPanels' },
  { id: 'window', labelKey: 'keymap.groupWindow' },
  { id: 'tabs', labelKey: 'keymap.groupTabs' },
  { id: 'content', labelKey: 'keymap.groupContent' },
  { id: 'browser', labelKey: 'keymap.groupBrowser' },
  { id: 'changes', labelKey: 'keymap.groupChanges' },
]

const BY_SHAPE: ReadonlyArray<{ shape: RegExp; group: KeymapGroup }> = [
  { shape: /^toggle:/, group: 'panels' },
  { shape: /^(tab\.|tab:|content\.new$|workbench\.moveTab)/, group: 'tabs' },
  { shape: /^(browser\.|view\.(zoom|reload))/, group: 'browser' },
  { shape: /^change\./, group: 'changes' },
]

export function keymapGroupOf(command: Pick<KeymapCommand, 'id' | 'app'>): KeymapGroup {
  return BY_SHAPE.find((row) => row.shape.test(command.id))?.group ?? (command.app ? 'window' : 'content')
}
