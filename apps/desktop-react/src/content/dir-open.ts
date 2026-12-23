import { isHomeRelativePath, resolveHomePath, sessionCwdOf } from '../data/files-source'
import { useSessionsSource } from '../data/sessions-source'
import { useExposeStore } from '../expose/store'
import { placeEntryRef } from '../stage/entries'
import { useWorkbenchStore } from '../workbench/store'
import { dirRef, normalizeDirPath } from './kinds/dir-ref'
import { notify } from '../services/notify'
import { t } from '../i18n'
import type { RegionId } from '../workbench/regions'

export const FILES_ITEM_ID = 'files'

export function sessionDirOf(): string | null {
  const sessionId = useExposeStore.getState().envSessionId
  return sessionCwdOf(useSessionsSource.getState().sessions, sessionId)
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
  useWorkbenchStore.getState().rememberRoot(path)
  placeEntryRef(FILES_ITEM_ID, dirRef(path), { region })
}

export function notifyDirOpenFailed(path: string): void {
  notify({
    level: 'warn',
    title: t('files.openDirFailed', { path }),
    source: 'files.open-dir',
    dedupeMs: 3000,
  })
}
