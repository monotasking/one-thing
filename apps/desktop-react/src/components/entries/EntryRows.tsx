import { memo } from 'react'
import { useSessionSidebarUi } from '../../expose/sidebar-store'
import { NavRow } from '../../expose/components/NavRows'
import type { StageEntryGroup, StageItemSpec } from '../../stage/types'
import { StatusDot } from '../../ui/StatusDot'
import { entryNodeId } from './entry-node'
import { useEntries, useEntry } from './use-entry'
import s from './EntryRows.module.css'

export function EntryRows({ group }: { group: StageEntryGroup }) {
  return useEntries(group).map((item) => <EntryRow key={item.id} item={item} />)
}

const EntryRow = memo(function EntryRow({ item }: { item: StageItemSpec }) {
  const entry = useEntry(item)
  return (
    <NavRow
      icon={entry.icon}
      label={entry.title}
      testId={`entry-${item.id}`}
      pressed={entry.on}
      trail={entry.dot ? <StatusDot tone="info" data-entry-dot="" /> : undefined}
      onClick={entry.press}
      onContextMenu={entry.onContextMenu}
      onPointerDown={entry.onPointerDown}
    />
  )
})

export function EntryKids() {
  return useEntries('session').map((item) => <EntryKid key={item.id} item={item} />)
}

const EntryKid = memo(function EntryKid({ item }: { item: StageItemSpec }) {
  const entry = useEntry(item)
  const active = useSessionSidebarUi((st) => st.focusVisible && st.activeId === entryNodeId(item.id))
  const Icon = entry.icon
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
    <div
      role="treeitem"
      id={`expose-entry-${item.id}`}
      data-testid={`entry-${item.id}`}
      data-focus-ring="active"
      data-active={active || undefined}
      aria-level={3}
      aria-selected={false}
      aria-checked={entry.on}
      className={s.kid}
      onClick={entry.press}
      onContextMenu={entry.onContextMenu}
      onPointerDown={entry.onPointerDown}
    >
      <Icon className={s.icon} strokeWidth={1.75} aria-hidden="true" />
      <span className={s.label}>{entry.title}</span>
      {entry.dot && <StatusDot tone="info" data-entry-dot="" />}
    </div>
  )
})
