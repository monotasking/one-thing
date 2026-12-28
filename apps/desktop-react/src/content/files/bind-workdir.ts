import { useCallback } from 'react'
import { t } from '../../i18n'
import { useAsyncPending } from '../../data/kernel'
import { sessionCwdOf } from '../../data/files-source'
import { sessionMutation, useSessionsSource, workdirKey } from '../../data/sessions-source'
import { notify } from '../../services/notify'
import { chooseNewSessionDir, useNewSessionDir } from '../../expose/store'
import { findSession } from '../../expose/projection'
import { sessionHomeOf } from '../session-home'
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

  return { cwd, pending, pick, choose }
}

export function useNewSessionWorkdir() {
  const cwd = useNewSessionDir()
  const pick = useCallback(() => {
    void requestDirectory(chooseNewSessionDir, {
      title: t('composer.workdirUnset'),
      defaultPath: cwd ?? undefined,
    })
  }, [cwd])
  return { cwd, pending: false, pick, choose: chooseNewSessionDir }
}

export function useSessionDir(sessionId: string) {
  const known = useSessionsSource((st) => findSession(st.sessions, sessionId) !== undefined)
  const bound = useBindWorkdir(sessionId)
  const fresh = useNewSessionWorkdir()
  const dir = sessionId === '' ? fresh : bound
  return { ...dir, choosable: sessionHomeOf(sessionId) === null && (sessionId === '' || known) }
}
