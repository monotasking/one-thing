import { MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { t } from '../i18n'
import { baseNameOf, useFilesSource } from '../data/files-source'
import { registerStageLauncher } from '../stage/launchers'
import { useWorkbenchStore } from '../workbench/store'
import { FILES_ITEM_ID, notifyDirOpenFailed, openDirectoryPanel, sessionDirOf } from './dir-open'
import { DIR_KIND, dirRef } from './kinds/dir-ref'
import { requestDirectory } from './files/open-dir-hub'
import type { RegionId } from '../workbench/regions'

export { FILES_ITEM_ID, openDirectoryPanel, sessionDirOf } from './dir-open'


export async function openSessionDirectory(region?: RegionId): Promise<void> {
  const cwd = sessionDirOf()
  const files = useFilesSource.getState()
  await files.setRoot(cwd)
  const root = useFilesSource.getState().root
  if (root && !(await openDirectoryPanel(root, region))) notifyDirOpenFailed(root)
}

function openRecentDirectory(path: string): void {
  void openDirectoryPanel(path).then((ok) => {
    if (!ok) notifyDirOpenFailed(path)
  })
}

function FilesLauncherMenuRows({ onDone }: { onDone: () => void }) {
  const recent = useWorkbenchStore((st) => st.recentRoots)
  return (
    <>
      {recent.length > 0 && (
        <>
          <MenuSection>{t('files.recentDirs')}</MenuSection>
          {recent.map((path) => (
            <MenuItem
              key={path}
              onClick={() => {
                openRecentDirectory(path)
                onDone()
              }}
            >
              
              {baseNameOf(path) || path}
            </MenuItem>
          ))}
          <MenuSeparator />
        </>
      )}
      <MenuItem
        onClick={() => {
          onDone()
          void requestDirectory()
        }}
      >
        {t('files.openDirTitle')}
      </MenuItem>
    </>
  )
}

registerStageLauncher(
  FILES_ITEM_ID,
  {
    open: () => void openSessionDirectory(),
    openIn: (region) => void openSessionDirectory(region),
    dragRef: () => {
      const cwd = sessionDirOf()
      return cwd ? dirRef(cwd) : null
    },
    residentKind: DIR_KIND,
    MenuRows: FilesLauncherMenuRows,
  },
  import.meta.hot,
)
