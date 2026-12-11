import { isHomeRelativePath, resolveHomePath, sessionCwdOf } from '../data/files-source'
import { useSessionsSource } from '../data/sessions-source'
import { useExposeStore } from '../expose/store'
import { findItem } from '../stage/items'
import { nextFloatId } from '../stage/placement'
import { useStageStore } from '../stage/store'
import { CENTER_REGION, edgeRegion, floatRegion } from '../workbench/regions'
import { refId } from '../workbench/kinds'
import { regionOfRefIn, useWorkbenchStore } from '../workbench/store'
import { dirRef, normalizeDirPath } from './kinds/dir-ref'
import { notify } from '../services/notify'
import { t } from '../i18n'
import type { PlacementMemory } from '../stage/types'
import type { ContentRef } from '../workbench/kinds'
import type { RegionId } from '../workbench/regions'


export const FILES_ITEM_ID = 'files'

export function sessionDirOf(): string | null {
  const sessionId = useExposeStore.getState().envSessionId
  return sessionCwdOf(useSessionsSource.getState().sessions, sessionId)
}

function regionForLauncher(ref: ContentRef): RegionId {
  const stage = useStageStore.getState()
  const memory: PlacementMemory | undefined = stage.memory[FILES_ITEM_ID]
  const wanted = memory ?? findItem(FILES_ITEM_ID)?.defaultPlacement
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

export function openDirectoryPanel(rawPath: string, region?: RegionId): Promise<boolean> {
  if (!rawPath) return Promise.resolve(false)
  if (!isHomeRelativePath(rawPath)) {
    placeDirectory(rawPath, region)
    return Promise.resolve(true)
  }
  return resolveHomePath(rawPath).then(
    (abs) => {
      placeDirectory(abs, region)
      return true
    },
    () => false,
  )
}

function placeDirectory(abs: string, region?: RegionId): void {
  const path = normalizeDirPath(abs)
  const ref = dirRef(path)
  useWorkbenchStore.getState().rememberRoot(path)
  useStageStore.getState().placeRef(ref, region ?? regionForLauncher(ref))
}

export function notifyDirOpenFailed(path: string): void {
  notify({
    level: 'warn',
    title: t('files.openDirFailed', { path }),
    source: 'files.open-dir',
    dedupeMs: 3000,
  })
}
