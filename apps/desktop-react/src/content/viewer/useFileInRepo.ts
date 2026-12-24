import { useSyncExternalStore } from 'react'
import { fileQueryOf, statusQuery, useChangesLive, useFileLive } from '../../data/changes-source'
import { useQuery } from '../../data/kernel'
import { useSessionsSource } from '../../data/sessions-source'
import { sessionSidebar } from '../../data/sessions-sidebar'

export interface FileInRepo {
  readonly workdir: string
  readonly path: string
  readonly base: string | null
}

export function workdirHolding(path: string, workdirs: Iterable<string | null | undefined>): string | null {
  let nearest: string | null = null
  for (const workdir of workdirs) {
    if (!workdir || !path.startsWith(`${workdir}/`)) continue
    if (nearest === null || workdir.length > nearest.length) nearest = workdir
  }
  return nearest
}

function subscribeWorkdirs(listener: () => void): () => void {
  const offs = [useSessionsSource.subscribe(listener), sessionSidebar()?.store.subscribe(listener)]
  return () => offs.forEach((off) => off?.())
}

function knownWorkdirs(): (string | null)[] {
  const cards = sessionSidebar()?.store.getState().cards.values() ?? []
  return [...useSessionsSource.getState().sessions.map((session) => session.projectId ?? null), ...Array.from(cards, (card) => card.workdir)]
}

export function useFileInRepo(path: string): FileInRepo | null {
  const workdir = useSyncExternalStore(subscribeWorkdirs, () => workdirHolding(path, knownWorkdirs()) ?? '')
  useChangesLive(workdir)
  const status = useQuery(statusQuery.get(workdir)).data
  const below = path.slice(workdir.length + 1)
  const repoPath = workdir && status?.repo ? (status.scope ? `${status.scope}/${below}` : below) : ''
  useFileLive(workdir, repoPath)
  const head = useQuery(fileQueryOf(workdir, repoPath)).data?.head
  if (!repoPath) return null
  return { workdir, path: repoPath, base: head && !head.binary && !head.truncated ? head.text : null }
}
