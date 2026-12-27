import { NEW_SESSION_KEY, SESSION_KIND } from './session-ref'
import { fixedPlacementOf, TASKS_ITEM_ID } from '../stage/items'
import { PANEL_KIND } from '../stage/panel-ref'
import { floatRegion } from '../workbench/regions'
import { DIR_KIND } from './kinds/dir-ref'
import type { ContentRef } from '../workbench/kinds'
import type { RefRewrite } from '../workbench/persist-migrate'

export const rewriteLegacyContentRef: RefRewrite = (ref: ContentRef): ContentRef | null => {
  if (ref.kind === LEGACY_CHAT_KIND) {
    return { kind: SESSION_KIND, key: ref.key === LEGACY_CHAT_KEY ? NEW_SESSION_KEY : ref.key }
  }
  if (ref.kind === LEGACY_DIR_KIND) return { kind: DIR_KIND, key: ref.key }
  if (ref.kind === PANEL_KIND && ref.key === RETIRED_DIFF_PANEL_ID) return null
  return ref
}

const LEGACY_CHAT_KIND = 'chat'
const LEGACY_CHAT_KEY = 'main'
const LEGACY_DIR_KIND = 'files-root'
const RETIRED_DIFF_PANEL_ID = 'diff'

export const unseatLayeredPanel: RefRewrite = (ref, region) => {
  if (ref.kind !== PANEL_KIND) return ref
  if (fixedPlacementOf(ref.key)) return null
  return ref.key === TASKS_ITEM_ID && region === floatRegion(TASKS_ITEM_ID) ? null : ref
}
