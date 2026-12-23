import { useBackendHas } from '../platform/backend-capabilities'
import { APPS_ITEM_ID, findItem } from '../stage/items'
import { EntryButton, EntryButtons } from './entries/EntryButton'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import s from './SidebarFoot.module.css'

const APPS = findItem(APPS_ITEM_ID)!

export function SidebarFoot() {
  const hasSpaces = useBackendHas()('spaces')
  return (
    <div className={s.foot} data-testid="sidebar-foot">
      {hasSpaces ? (
        <WorkspaceSwitcher />
      ) : (
        <>
          <EntryButton item={APPS} size="md" />
          <span className={s.space} />
        </>
      )}
      <EntryButtons group="global" size="md" />
    </div>
  )
}
