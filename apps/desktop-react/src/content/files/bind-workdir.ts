import { useCallback } from 'react'
import { t } from '../../i18n'
import { useAsyncPending } from '../../data/kernel'
import { sessionCwdOf } from '../../data/files-source'
import { canAddWorkdirLater, sessionMutation, useSessionsSource, workdirKey } from '../../data/sessions-source'
import { notify } from '../../services/notify'
import { requestDirectory } from './open-dir-hub'

export function useBindWorkdir(sessionId: string) {
  const cwd = useSessionsSource((st) => sessionCwdOf(st.sessions, sessionId))
  const setWorkingDirectory = useSessionsSource((st) => st.setWorkingDirectory)
  const pending = useAsyncPending(sessionMutation, workdirKey(sessionId))

  const pick = useCallback(() => {
    if (!sessionId || pending) return
    void requestDirectory(
      async (path) => {
        const outcome = await setWorkingDirectory(sessionId, path)
        if (outcome.ok) return
        notify({
          level: 'warn',
          source: 'composer.workdir',
          title: t('files.bindFailed'),
          body: outcome.error,
        })
      },
      { title: t('composer.workdirUnset'), defaultPath: cwd ?? undefined },
    )
  }, [sessionId, pending, cwd, setWorkingDirectory])

  return { cwd, pending, pick, canPick: cwd !== null || canAddWorkdirLater() }
}
