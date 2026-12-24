import { useCallback } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { useT } from '../i18n'
import { toggleShelf, useShelfOpen } from '../stage/shelf-toggle'
import type { ShelfSide } from '../stage/types'
import { IconButton } from '../ui/IconButton'
import { SHELF_LABEL_KEY } from './EdgeShelf'
import { DotIconButton } from './entries/EntryButton'
import { useEntriesDot } from './entries/use-entry'
import { PanelBottom, PanelLeft, PanelRight } from './icons'
import { toggleWithFlight } from './shelf-toggle-flight'

export const SHELF_ICON = { left: PanelLeft, right: PanelRight, bottom: PanelBottom } as const

export function LeftShelfToggle({ place }: { place: 'shelf' | 'topbar' }) {
  const t = useT()
  const news = useEntriesDot('global')
  const onClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) =>
      toggleWithFlight(event.currentTarget, place === 'topbar' ? 1 : -1, () => toggleShelf('left')),
    [place],
  )
  return (
    <DotIconButton
      dot={place === 'topbar' && news}
      icon={SHELF_ICON.left}
      size="xs"
      label={t(place === 'shelf' ? 'shelf.collapse' : 'shelf.expand', { name: t(SHELF_LABEL_KEY.left) })}
      data-shelf-toggle="left"
      onClick={onClick}
    />
  )
}

export function ShelfToggle({ side }: { side: Exclude<ShelfSide, 'left'> }) {
  const t = useT()
  const open = useShelfOpen(side)
  return (
    <IconButton
      icon={SHELF_ICON[side]}
      size="sm"
      label={t(open ? 'shelf.collapse' : 'shelf.expand', { name: t(SHELF_LABEL_KEY[side]) })}
      pressed={open}
      data-shelf-toggle={side}
      onClick={() => toggleShelf(side)}
    />
  )
}
