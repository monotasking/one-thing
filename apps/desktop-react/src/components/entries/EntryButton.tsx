import { memo } from 'react'
import type { StageEntryGroup, StageItemSpec } from '../../stage/types'
import { IconButton, type IconButtonProps } from '../../ui/IconButton'
import { StatusDot } from '../../ui/StatusDot'
import { useEntries, useEntry } from './use-entry'
import s from './EntryButton.module.css'

type ButtonSize = IconButtonProps['size']

export function DotIconButton({ dot, ...button }: IconButtonProps & { dot: boolean }) {
  return (
    <span className={s.slot} data-dot-slot="">
      <IconButton {...button} />
      {dot && <StatusDot tone="info" size="sm" className={s.mark} data-entry-dot="" />}
    </span>
  )
}

export function EntryButtons({ group, size }: { group: StageEntryGroup; size: ButtonSize }) {
  return useEntries(group).map((item) => <EntryButton key={item.id} item={item} size={size} />)
}

export const EntryButton = memo(function EntryButton({ item, size }: { item: StageItemSpec; size: ButtonSize }) {
  const entry = useEntry(item)
  return (
    <DotIconButton
      dot={entry.dot}
      icon={entry.icon}
      size={size}
      label={entry.title}
      pressed={entry.on}
      testId={`entry-${item.id}`}
      data-entry={item.id}
      onClick={entry.press}
      onContextMenu={entry.onContextMenu}
      onPointerDown={entry.onPointerDown}
    />
  )
})
