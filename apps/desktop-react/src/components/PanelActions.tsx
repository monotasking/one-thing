import type { ReactNode } from 'react'
import { useT } from '../i18n'
import { itemIdOfRef } from '../stage/entries'
import { IconButton } from '../ui/IconButton'
import type { ContentRef } from '../workbench/kinds'
import { openEntryMenu, type EntryMenuTarget } from './entries/entry-menu'
import { Ellipsis, Minus, X } from './icons'

export const entryTargetOf = (ref: ContentRef): EntryMenuTarget => {
  const itemId = itemIdOfRef(ref)
  return itemId ? { kind: 'item', itemId } : { kind: 'ref', ref }
}

export function PanelActions({
  contentRef,
  hide,
  hideLook,
  rows,
}: {
  contentRef: ContentRef
  hide?: () => void
  hideLook: 'collapse' | 'close'
  rows?: (done: () => void) => ReactNode
}) {
  const t = useT()
  return (
    <>
      <IconButton
        icon={Ellipsis}
        size="xs"
        label={t('place.more')}
        aria-haspopup="menu"
        testId="panel-more"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          openEntryMenu({ target: entryTargetOf(contentRef), x: box.left, y: box.bottom, rows })
        }}
      />
      {hide && (
        <IconButton
          icon={hideLook === 'collapse' ? Minus : X}
          size="xs"
          label={t(hideLook === 'collapse' ? 'place.hide' : 'common.close')}
          testId="panel-hide"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={hide}
        />
      )}
    </>
  )
}
