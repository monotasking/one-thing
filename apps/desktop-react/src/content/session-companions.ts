import { sessionCwdOf } from '../data/files-source'
import { currentSessions, onSessionsDeleted, useSessionsSource } from '../data/sessions-source'
import { useExposeStore } from '../expose/store'
import { useWorkbenchStore } from '../workbench/store'
import { normalizeDirPath } from './kinds/dir-ref'
import type { CompanionEnv } from '../workbench/kinds'


export function companionScopeOf(sessionId: string, workdir: string | null): string {
  if (!sessionId) return ''
  return workdir ? `workdir:${normalizeDirPath(workdir)}` : `session:${sessionId}`
}

export function companionEnvOf(sessionId: string): CompanionEnv {
  const workdir = sessionCwdOf(currentSessions(), sessionId)
  return { sessionId, workdir, scope: companionScopeOf(sessionId, workdir) }
}

let queued: { from: string; to: string; env: CompanionEnv } | null = null

let lastScope = ''

function enqueueSwap(from: string, to: string, env: CompanionEnv): void {
  if (from === to) return
  if (queued) {
    queued = { from: queued.from, to, env }
    return
  }
  queued = { from, to, env }
  queueMicrotask(() => {
    const now = queued
    queued = null
    if (!now || now.from === now.to) return
    useWorkbenchStore.getState().swapCompanions(now.from, now.to, now.env)
  })
}

export function scheduleCompanionSwap(from: string, to: string): void {
  const fromScope = companionEnvOf(from).scope
  const target = companionEnvOf(to)
  lastScope = target.scope
  enqueueSwap(fromScope, target.scope, target)
}

export function syncCompanionScope(): void {
  const sessionId = useExposeStore.getState().envSessionId
  if (sessionId && !currentSessions().some((session) => session.id === sessionId)) return
  const env = companionEnvOf(sessionId)
  if (env.scope === lastScope) return
  if (!lastScope) {
    lastScope = env.scope
    return
  }
  const from = lastScope
  lastScope = env.scope
  enqueueSwap(from, env.scope, env)
}

let stopDeleted: (() => void) | null = null
let stopRoster: (() => void) | null = null

export function startCompanionUpkeep(): () => void {
  stopCompanionUpkeep()
  lastScope = ''
  syncCompanionScope()
  stopRoster = useSessionsSource.subscribe(() => syncCompanionScope())
  stopDeleted = onSessionsDeleted((ids) => {
    const gone = [...ids, ...ids.map((id) => `session:${id}`)]
    if (gone.length > 0) useWorkbenchStore.getState().forgetCompanions(gone)
  })
  return stopCompanionUpkeep
}

export function stopCompanionUpkeep(): void {
  stopRoster?.()
  stopRoster = null
  stopDeleted?.()
  stopDeleted = null
  queued = null
  lastScope = ''
}

if (import.meta.hot) import.meta.hot.dispose(stopCompanionUpkeep)
