import { RETIRED_SESSIONS_ITEM_ID } from '../stage/items'
import { toggleCommandId } from './transitions'

export const SIDEBAR_COMMAND_ID = toggleCommandId(RETIRED_SESSIONS_ITEM_ID)
