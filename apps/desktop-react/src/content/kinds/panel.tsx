import { registerContentKind } from '../../workbench/kinds'
import { PANEL_KIND } from '../../stage/panel-ref'
import { findItem, SESSIONS_ITEM_ID } from '../../stage/items'
import { PANEL_HEADERS, renderContent } from '../index'
import { t } from '../../i18n'
import type { ContentRef } from '../../workbench/kinds'

registerContentKind(
  {
    id: PANEL_KIND,
    singleton: true,
    level: (ref: ContentRef) => findItem(ref.key)?.level ?? 'space',
    exists: (ref: ContentRef) => findItem(ref.key) !== undefined,
    title: (ref: ContentRef) => {
      const item = findItem(ref.key)
      return { text: item ? t(item.titleKey) : ref.key }
    },
    icon: (ref: ContentRef) => findItem(ref.key)?.icon ?? 'LayoutGrid',
    render: (ref, visibility) => renderContent(ref.key, visibility),
    stripHeader: (ref: ContentRef) => PANEL_HEADERS[ref.key],
    stripHeaderPinned: (ref: ContentRef) => ref.key === SESSIONS_ITEM_ID,
  },
  import.meta.hot,
)
