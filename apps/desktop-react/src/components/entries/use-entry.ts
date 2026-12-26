import { useCallback } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useT } from '../../i18n'
import { useBackendHas } from '../../platform/backend-capabilities'
import { useUnreadCount } from '../../services/notify-store'
import { useEntryVisible, pressStageItem } from '../../stage/entries'
import { fixedPlacementOf, itemsOfEntry, NOTIFICATIONS_ITEM_ID } from '../../stage/items'
import { stageLauncherOf } from '../../stage/launchers'
import { panelRef } from '../../stage/panel-ref'
import { useTileDots } from '../../stage/tile-dots'
import type { StageEntryGroup, StageItemSpec } from '../../stage/types'
import { useContentDrag } from '../../workbench/useContentDrag'
import { resolveIcon, type LucideIcon } from '../icons'
import { openEntryMenu } from './entry-menu'

export interface EntryView {
  readonly title: string
  readonly icon: LucideIcon
  readonly on: boolean
  readonly dot: boolean
  readonly press: () => void
  readonly onContextMenu: (e: ReactMouseEvent<HTMLElement>) => void
  readonly onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void
}

export function useEntries(group: StageEntryGroup): StageItemSpec[] {
  const has = useBackendHas()
  return itemsOfEntry(group).filter((item) => has(item.requires, item.nextOnly))
}

function useEntryDot(): (itemId: string) => boolean {
  const dots = useTileDots((st) => st.dots)
  const unread = useUnreadCount() > 0
  return (itemId) => dots[itemId] === true || (itemId === NOTIFICATIONS_ITEM_ID && unread)
}

export function useEntriesDot(group: StageEntryGroup): boolean {
  const lit = useEntryDot()
  return useEntries(group).some((item) => lit(item.id))
}

export function useEntry(item: StageItemSpec): EntryView {
  const t = useT()
  const on = useEntryVisible(item.id)
  const lit = useEntryDot()
  const press = useCallback(() => pressStageItem(item.id), [item.id])
  const onContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      e.preventDefault()
      openEntryMenu({ target: { kind: 'item', itemId: item.id }, x: e.clientX, y: e.clientY })
    },
    [item.id],
  )
  const onPointerDown = useContentDrag({
    ref: () => {
      if (fixedPlacementOf(item.id)) return null
      const launcher = stageLauncherOf(item.id)
      return launcher?.dragRef ? launcher.dragRef() : panelRef(item.id)
    },
  })
  return {
    title: t(item.titleKey),
    icon: resolveIcon(item.icon),
    on,
    dot: lit(item.id),
    press,
    onContextMenu,
    onPointerDown,
  }
}
