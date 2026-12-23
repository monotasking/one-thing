import { useCallback, useRef, useState } from 'react'
import { useT } from '../i18n'
import type { StageItemSpec } from '../stage/types'
import { Menu, MenuItem } from '../ui/Menu'
import { StatusDot } from '../ui/StatusDot'
import { DotIconButton, EntryButtons } from './entries/EntryButton'
import { useEntries, useEntriesDot, useEntry } from './entries/use-entry'
import { Ellipsis } from './icons'
import s from './SessionEntries.module.css'

export function SessionEntries() {
  const t = useT()
  return (
    <>
      <div className={s.row} role="group" aria-label={t('topbar.entries')} data-testid="session-entries">
        <EntryButtons group="session" size="sm" />
      </div>
      <FoldedEntries />
    </>
  )
}

function FoldedEntries() {
  const t = useT()
  const items = useEntries('session')
  const dot = useEntriesDot('session')
  const [open, setOpen] = useState(false)
  const slotRef = useRef<HTMLDivElement>(null)
  const anchor = useCallback(() => slotRef.current?.getBoundingClientRect() ?? null, [])
  const close = useCallback(() => setOpen(false), [])
  return (
    <div ref={slotRef} className={s.folded}>
      <DotIconButton
        dot={dot}
        icon={Ellipsis}
        label={t('place.more')}
        testId="session-entries-more"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      />
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={anchor}
          anchorPlace="below-end"
          owner={slotRef}
          label={t('topbar.entries')}
          minWidth="var(--entry-menu-w)"
          onClose={close}
        >
          {items.map((item) => <FoldedEntry key={item.id} item={item} onDone={close} />)}
        </Menu>
      )}
    </div>
  )
}

function FoldedEntry({ item, onDone }: { item: StageItemSpec; onDone: () => void }) {
  const entry = useEntry(item)
  return (
    <MenuItem
      icon={entry.icon}
      checked={entry.on}
      checkbox
      testId={`more-${item.id}`}
      shortcut={entry.dot ? <StatusDot tone="info" size="sm" data-entry-dot="" /> : undefined}
      onClick={() => {
        onDone()
        entry.press()
      }}
    >
      {entry.title}
    </MenuItem>
  )
}
