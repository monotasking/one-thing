import { MenuItem, MenuSection } from '../ui/Menu'
import { t } from '../i18n'
import { baseNameOf } from '../data/files-source'
import { notify } from '../services/notify'
import { registerStageLauncher } from '../stage/launchers'
import { placeEntryRef } from '../stage/entries'
import { useWorkbenchStore } from '../workbench/store'
import { sessionDirOf } from './dir-open'
import { DIFF_KIND, diffRef } from './kinds/diff-ref'
import type { RegionId } from '../workbench/regions'

export const DIFF_ITEM_ID = 'diff'

export function openChangesPanel(workdir: string, region?: RegionId): void {
  if (!workdir) return
  placeEntryRef(DIFF_ITEM_ID, diffRef(workdir), { region })
}

export function openSessionChanges(region?: RegionId): void {
  const cwd = sessionDirOf()
  if (cwd) {
    openChangesPanel(cwd, region)
    return
  }
  notify({
    level: 'info',
    title: t('diff.noWorkdir'),
    source: 'diff-launcher',
    dedupeMs: 3000,
  })
}

function DiffLauncherMenuRows({ onDone }: { onDone: () => void }) {
  const recent = useWorkbenchStore((st) => st.recentRoots)
  if (recent.length === 0) return null
  return (
    <>
      <MenuSection>{t('files.recentDirs')}</MenuSection>
      {recent.map((path) => (
        <MenuItem
          key={path}
          onClick={() => {
            openChangesPanel(path)
            onDone()
          }}
        >
          
          {baseNameOf(path) || path}
        </MenuItem>
      ))}
    </>
  )
}

registerStageLauncher(
  DIFF_ITEM_ID,
  {
    open: () => openSessionChanges(),
    dragRef: () => {
      const cwd = sessionDirOf()
      return cwd ? diffRef(cwd) : null
    },
    residentKind: DIFF_KIND,
    MenuRows: DiffLauncherMenuRows,
  },
  import.meta.hot,
)
