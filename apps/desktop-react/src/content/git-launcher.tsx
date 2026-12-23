import { MenuItem, MenuSection } from '../ui/Menu'
import { t } from '../i18n'
import { baseNameOf } from '../data/files-source'
import { notify } from '../services/notify'
import { registerStageLauncher } from '../stage/launchers'
import { placeEntryRef } from '../stage/entries'
import { useWorkbenchStore } from '../workbench/store'
import { sessionDirOf } from './dir-open'
import { GIT_KIND, gitRef } from './kinds/git-ref'
import type { RegionId } from '../workbench/regions'

export const GIT_ITEM_ID = 'git'

export function openGitPanel(workdir: string, region?: RegionId): void {
  if (!workdir) return
  placeEntryRef(GIT_ITEM_ID, gitRef(workdir), { region })
}

export function openSessionGit(region?: RegionId): void {
  const cwd = sessionDirOf()
  if (cwd) {
    openGitPanel(cwd, region)
    return
  }
  notify({
    level: 'info',
    title: t('diff.noWorkdir'),
    source: 'git-launcher',
    dedupeMs: 3000,
  })
}

function GitLauncherMenuRows({ onDone }: { onDone: () => void }) {
  const recent = useWorkbenchStore((st) => st.recentRoots)
  if (recent.length === 0) return null
  return (
    <>
      <MenuSection>{t('files.recentDirs')}</MenuSection>
      {recent.map((path) => (
        <MenuItem
          key={path}
          onClick={() => {
            openGitPanel(path)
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
  GIT_ITEM_ID,
  {
    open: () => openSessionGit(),
    dragRef: () => {
      const cwd = sessionDirOf()
      return cwd ? gitRef(cwd) : null
    },
    residentKind: GIT_KIND,
    MenuRows: GitLauncherMenuRows,
  },
  import.meta.hot,
)
