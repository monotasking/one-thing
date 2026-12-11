import { MenuItem, MenuSection } from '../ui/Menu'
import { t } from '../i18n'
import { baseNameOf } from '../data/files-source'
import { notify } from '../services/notify'
import { findItem } from '../stage/items'
import { registerStageLauncher } from '../stage/launchers'
import { nextFloatId } from '../stage/placement'
import { useStageStore } from '../stage/store'
import { CENTER_REGION, edgeRegion, floatRegion } from '../workbench/regions'
import { refId } from '../workbench/kinds'
import { regionOfRefIn, useWorkbenchStore } from '../workbench/store'
import { sessionDirOf } from './dir-open'
import { DIFF_KIND, diffRef } from './kinds/diff-ref'
import type { PlacementMemory } from '../stage/types'
import type { ContentRef } from '../workbench/kinds'
import type { RegionId } from '../workbench/regions'


export const DIFF_ITEM_ID = 'diff'

function regionForLauncher(ref: ContentRef): RegionId {
  const stage = useStageStore.getState()
  const memory: PlacementMemory | undefined = stage.memory[DIFF_ITEM_ID]
  const wanted = memory ?? findItem(DIFF_ITEM_ID)?.defaultPlacement
  if (wanted?.kind === 'edge') return edgeRegion(wanted.side)
  if (wanted?.kind === 'float') {
    const already = regionOfRefIn(useWorkbenchStore.getState().regions, refId(ref))
    if (already?.startsWith('float:')) return already
    const winId = nextFloatId()
    useStageStore.getState().ensureFloatRect(winId)
    return floatRegion(winId)
  }
  return CENTER_REGION
}

export function openChangesPanel(workdir: string, region?: RegionId): void {
  if (!workdir) return
  const ref = diffRef(workdir)
  useStageStore.getState().placeRef(ref, region ?? regionForLauncher(ref))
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
    open: openSessionChanges,
    openIn: openSessionChanges,
    dragRef: () => {
      const cwd = sessionDirOf()
      return cwd ? diffRef(cwd) : null
    },
    residentKind: DIFF_KIND,
    MenuRows: DiffLauncherMenuRows,
  },
  import.meta.hot,
)
