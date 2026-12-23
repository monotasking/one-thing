import { NEW_SESSION_KEY, SESSION_KIND } from './session-ref'
import { PANEL_KIND } from '../stage/panel-ref'
import { DIR_KIND } from './kinds/dir-ref'
import type { ContentRef } from '../workbench/kinds'
import type { RefRewrite } from '../workbench/persist-migrate'
import { RETIRED_SESSIONS_ITEM_ID } from '../stage/items'

export const rewriteLegacyContentRef: RefRewrite = (ref: ContentRef): ContentRef | null => {
  if (ref.kind === LEGACY_CHAT_KIND) {
    return { kind: SESSION_KIND, key: ref.key === LEGACY_CHAT_KEY ? NEW_SESSION_KEY : ref.key }
  }
  if (ref.kind === LEGACY_DIR_KIND) return { kind: DIR_KIND, key: ref.key }
  if (ref.kind === PANEL_KIND && RETIRED_PANEL_IDS.includes(ref.key)) return null
  if (ref.kind === RETIRED_PICKER_KIND) return null
  return ref
}

const LEGACY_CHAT_KIND = 'chat'
const LEGACY_CHAT_KEY = 'main'
const LEGACY_DIR_KIND = 'files-root'
const RETIRED_PANEL_IDS = ['diff', RETIRED_SESSIONS_ITEM_ID]
const RETIRED_PICKER_KIND = 'shelf-picker'
