import { useT } from '../i18n'
import { useBackendHas } from '../platform/backend-capabilities'
import { APPS_ITEM_ID, TASKS_ITEM_ID, findItem } from '../stage/items'
import { IconButton } from '../ui/IconButton'
import { useWorkspacePalette } from '../workspace/components/palette-hub'
import { EntryButton } from './entries/EntryButton'
import { useEntries } from './entries/use-entry'
import { Plus } from './icons'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import s from './SidebarFoot.module.css'

const APPS = findItem(APPS_ITEM_ID)!

export function SidebarFoot() {
  const t = useT()
  const hasSpaces = useBackendHas()('spaces')
  const entries = useEntries('global')
  const button = (item: (typeof entries)[number]) => <EntryButton key={item.id} item={item} size="md" />
  return (
    <div className={s.foot} data-testid="sidebar-foot">
      <div className={s.side}>{entries.filter((item) => item.id !== TASKS_ITEM_ID).reverse().map(button)}</div>
      {hasSpaces ? <WorkspaceSwitcher /> : <span />}
      <div className={s.side} data-end="">
        {entries.filter((item) => item.id === TASKS_ITEM_ID).map(button)}
        {hasSpaces ? (
          <IconButton
            icon={Plus}
            size="md"
            label={t('workspace.create')}
            testId="space-new"
            onClick={() => useWorkspacePalette.getState().setOpen(true)}
          />
        ) : (
          <EntryButton item={APPS} size="md" />
        )}
      </div>
    </div>
  )
}
