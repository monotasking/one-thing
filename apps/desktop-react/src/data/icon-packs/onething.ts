import type { IconPack } from '../icon-pack'
import { FILE_TYPE_ICON_SLOTS } from './file-types'
import { LANGUAGE_ICON_SLOTS } from './languages'

export const ONETHING_ICON_PACK: IconPack = {
  id: 'builtin',
  name: 'Onething',
  slots: {
    ...FILE_TYPE_ICON_SLOTS,
    ...LANGUAGE_ICON_SLOTS,
  },
}
