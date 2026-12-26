import { useCallback } from 'react'
import { t } from '../../i18n'
import { useAsyncPending } from '../../data/kernel'
import { sessionCwdOf } from '../../data/files-source'
import { canAddWorkdirLater, sessionMutation, useSessionsSource, workdirKey } from '../../data/sessions-source'
import { notify } from '../../services/notify'
import { chooseNewSessionDir, useNewSessionDir } from '../../expose/store'
import { requestDirectory } from './open-dir-hub'

export function useBindWorkdir(sessionId: string) {
  const cwd = useSessionsSource((st) => sessionCwdOf(st.sessions, sessionId))
  const setWorkingDirectory = useSessionsSource((st) => st.setWorkingDirectory)
  const pending = useAsyncPending(sessionMutation, workdirKey(sessionId))

  const choose = useCallback(
    async (path: string) => {
      const outcome = await setWorkingDirectory(sessionId, path)
      if (outcome.ok) return
      notify({
        level: 'warn',
        source: 'composer.workdir',
        title: t('files.bindFailed'),
        body: outcome.error,
      })
    },
    [sessionId, setWorkingDirectory],
  )

  const pick = useCallback(() => {
    if (!sessionId || pending) return
    void requestDirectory(choose, { title: t('composer.workdirUnset'), defaultPath: cwd ?? undefined })
  }, [sessionId, pending, cwd, choose])

  return { cwd, pending, pick, choose, canPick: cwd !== null || canAddWorkdirLater() }
}

export function useNewSessionWorkdir() {
  const cwd = useNewSessionDir()
  const pick = useCallback(() => {
    void requestDirectory(chooseNewSessionDir, {
      title: t('composer.workdirUnset'),
      defaultPath: cwd ?? undefined,
    })
  }, [cwd])
  return { cwd, pending: false, pick, choose: chooseNewSessionDir, canPick: true }
}
