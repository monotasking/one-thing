import { useBackendHas } from '../platform/backend-capabilities'
import { findItem, SETTINGS_ITEM_ID } from '../stage/items'
import { IconButton } from '../ui/IconButton'
import { useEntry } from './entries/use-entry'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import s from './SidebarFoot.module.css'

const SETTINGS = findItem(SETTINGS_ITEM_ID)!

export function SidebarFoot() {
  const hasSpaces = useBackendHas()('spaces')
  return (
    <div className={s.foot} data-testid="sidebar-foot">
      {hasSpaces ? <WorkspaceSwitcher form="row" /> : <span className={s.space} />}
      <SettingsButton testId="entry-settings" />
    </div>
  )
}

export function SettingsButton({ testId }: { testId: string }) {
  const entry = useEntry(SETTINGS)
  return (
    <IconButton
      icon={entry.icon}
      size="md"
      label={entry.title}
      pressed={entry.on}
      testId={testId}
      onClick={entry.press}
      onContextMenu={entry.onContextMenu}
      onPointerDown={entry.onPointerDown}
    />
  )
}
