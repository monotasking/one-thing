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

/**
 * **只属于这一条会话的那一格账**(12-31 标签整理第二期 ④):网页这类自述 `perSession` 的内容
 * 按它收放,同一个工作目录下的会话也各记各的。前缀与 `companionScopeOf` 的两种不同,不会撞键。
 */
export function ownCompanionScopeOf(sessionId: string): string {
  return sessionId ? `own:${sessionId}` : ''
}

export function companionEnvOf(sessionId: string): CompanionEnv {
  const workdir = sessionCwdOf(currentSessions(), sessionId)
  const scope = companionScopeOf(sessionId, workdir)
  const ownScope = ownCompanionScopeOf(sessionId)
  return ownScope ? { sessionId, workdir, scope, ownScope } : { sessionId, workdir, scope }
}

/** 一次切换:两层各一对作用域键(`shared` 按工作目录,`own` 按会话)。 */
interface ScopePair {
  readonly shared: string
  readonly own: string
}

const NO_SCOPE: ScopePair = { shared: '', own: '' }

function pairOf(env: CompanionEnv): ScopePair {
  return { shared: env.scope, own: env.ownScope ?? '' }
}

let queued: { from: ScopePair; to: ScopePair; env: CompanionEnv } | null = null

let last: ScopePair = NO_SCOPE

function samePair(a: ScopePair, b: ScopePair): boolean {
  return a.shared === b.shared && a.own === b.own
}

function enqueueSwap(from: ScopePair, to: ScopePair, env: CompanionEnv): void {
  if (samePair(from, to)) return
  if (queued) {
    queued = { from: queued.from, to, env }
    return
  }
  queued = { from, to, env }
  queueMicrotask(() => {
    const now = queued
    queued = null
    if (!now || samePair(now.from, now.to)) return
    const store = useWorkbenchStore.getState()
    store.swapCompanions(now.from.shared, now.to.shared, now.env, 'shared')
    store.swapCompanions(now.from.own, now.to.own, now.env, 'own')
  })
}

export function scheduleCompanionSwap(from: string, to: string): void {
  const source = pairOf(companionEnvOf(from))
  const target = companionEnvOf(to)
  last = pairOf(target)
  enqueueSwap(source, last, target)
}

export function syncCompanionScope(): void {
  const sessionId = useExposeStore.getState().envSessionId
  if (sessionId && !currentSessions().some((session) => session.id === sessionId)) return
  const env = companionEnvOf(sessionId)
  const now = pairOf(env)
  if (samePair(now, last)) return
  if (!last.shared && !last.own) {
    last = now
    return
  }
  const from = last
  last = now
  enqueueSwap(from, now, env)
}

/** 此刻在场的那条会话自己的那一格账(第二期 ④;没有会话 = 空串)。 */
export function currentOwnCompanionScope(): string {
  return last.own
}

let stopDeleted: (() => void) | null = null
let stopRoster: (() => void) | null = null

export function startCompanionUpkeep(): () => void {
  stopCompanionUpkeep()
  last = NO_SCOPE
  syncCompanionScope()
  stopRoster = useSessionsSource.subscribe(() => syncCompanionScope())
  stopDeleted = onSessionsDeleted((ids) => {
    const gone = [...ids, ...ids.map((id) => `session:${id}`), ...ids.map(ownCompanionScopeOf)]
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
  last = NO_SCOPE
}

if (import.meta.hot) import.meta.hot.dispose(stopCompanionUpkeep)
