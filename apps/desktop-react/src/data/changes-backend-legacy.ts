import type { ResourceReadView } from '@shared/ipc/resources'
import { onRunEnded } from './chat-source'
import type { ChangesBackend } from './changes-backend'
import type { GitDiffView, GitFileView, GitStatusView } from './changes-source'
import { gitPort, gitRef } from './git-port'
import { useExposeStore } from '../expose/store'



function readFailureText(view: ResourceReadView): string {
  switch (view.kind) {
    case 'invalid':
      return view.message
    case 'denied':
      return view.reason
    case 'failed':
      return view.error.message
    default:
      return ''
  }
}

function originSessionId(): string | undefined {
  return useExposeStore.getState().envSessionId || undefined
}

async function readGit<T>(
  ref: string,
  name: string,
  query?: Record<string, unknown>,
): Promise<T> {
  const port = await gitPort()
  await port.ready()
  const answer = await port.read(ref, name, query, originSessionId())
  if (answer.kind === 'ok') return answer.value as T
  throw new Error(readFailureText(answer))
}

export function readLegacyGitDiff(root: string, path: string): Promise<GitDiffView> {
  return readGit<GitDiffView>(gitRef(root), 'diff', { path })
}

export const legacyChangesBackend: ChangesBackend = {
  status: (root) => readGit<GitStatusView>(gitRef(root), 'status'),
  file: (root, path) => readGit<GitFileView>(gitRef(root), 'file', { path }),
  watch: (onStale) =>
    onRunEnded((sessionId) => {
      if (sessionId !== originSessionId()) return
      onStale(null)
    }),
}
