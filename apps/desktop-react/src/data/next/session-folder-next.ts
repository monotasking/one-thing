import { useEffect, useState } from 'react'
import { backendContract } from '@onething/contract/backend'
import { nextApi } from './next-connection'

const sessionsRoot: { value: string | null; loading: Promise<string | null> | null } = { value: null, loading: null }

function loadSessionsRoot(): Promise<string | null> {
  sessionsRoot.loading ??= nextApi(backendContract)
    .then((backend) => backend.queries.status({}))
    .then((status) => {
      const root: unknown = status.sessionsRoot
      sessionsRoot.value = typeof root === 'string' && root !== '' ? root : null
      return sessionsRoot.value
    })
    .finally(() => {
      sessionsRoot.loading = null
    })
  return sessionsRoot.loading
}

export function sessionFolderPath(root: string, sessionId: string): string {
  const separator = root.includes('\\') ? '\\' : '/'
  return `${root}${separator}${sessionId}`
}

export function useSessionFolder(sessionId: string, enabled: boolean): string | null {
  const [root, setRoot] = useState(sessionsRoot.value)
  useEffect(() => {
    if (!enabled || root !== null) return
    let live = true
    loadSessionsRoot().then(
      (value) => {
        if (live) setRoot(value)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [enabled, root])
  return root === null ? null : sessionFolderPath(root, sessionId)
}
