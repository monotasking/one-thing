import { chatSources } from '../data/chat-source'
import { currentSessions, onSessionsRemoved, useSessionsSource } from '../data/sessions-source'
import { useExposeStore } from '../expose/store'
import { useWorkbenchStore } from '../workbench/store'
import {
  scheduleCompanionSwap,
  startCompanionUpkeep,
  stopCompanionUpkeep,
} from './session-companions'
import { parkedSessionIds, reconcileSessionParks, stopSessionParks } from './session-park'
import {
  currentSessionOf,
  leafShowsSession,
  openSessionIdsIn,
  sessionRefAlive,
} from './session-ref'
import { CENTER_REGION } from '../workbench/regions'
import { rememberHome } from '../workbench/home-tab'
import type { ContentRef } from '../workbench/kinds'


export function sessionAlive(ref: ContentRef): boolean {
  return sessionRefAlive(ref, liveSessionIds())
}

function liveSessionIds(): Set<string> {
  return new Set(currentSessions().map((session) => session.id))
}

function keepLastHome(): void {
  const { regions } = useWorkbenchStore.getState()
  const center = regions[CENTER_REGION]
  const next = center ? rememberHome(center) : center
  if (next !== center) useWorkbenchStore.setState({ regions: { ...regions, [CENTER_REGION]: next } })
}

export function syncSessionProjection(): void {
  keepLastHome()
  const workbench = useWorkbenchStore.getState()
  reconcileSessionParks(workbench.regions)
  const next = currentSessionOf(workbench.regions, workbench.focusLeafId)
  const state = useExposeStore.getState()
  const open = openSessionIdsIn(workbench.regions, workbench.hidden)
  const focusBound = leafShowsSession(workbench.regions, workbench.focusLeafId) && next !== ''
  const envStays = !focusBound
    && state.envSessionId !== ''
    && currentSessions().some((session) => session.id === state.envSessionId)
  const env = envStays ? state.envSessionId : next

  if (state.currentSessionId !== next || state.envSessionId !== env) {
    useExposeStore.setState({ currentSessionId: next, envSessionId: env })
    if (state.envSessionId !== env) scheduleCompanionSwap(state.envSessionId, env)
  }

  chatSources.setCurrent(next)

  reconcileSessionRefs([...open, ...parkedSessionIds()])
}

const held = new Set<string>()

function reconcileSessionRefs(open: readonly string[]): void {
  const want = new Set(open)
  for (const id of want) {
    if (held.has(id)) continue
    held.add(id)
    chatSources.acquire(id)
  }
  for (const id of [...held]) {
    if (want.has(id)) continue
    held.delete(id)
    chatSources.release(id)
  }
}

let stopSubscription: (() => void) | null = null

let stopRoster: (() => void) | null = null

export function startSessionProjection(): () => void {
  stopSessionProjection()
  syncSessionProjection()
  stopSubscription = useWorkbenchStore.subscribe(syncSessionProjection)
  let hadRoster = currentSessions().length > 0
  const offRoster = useSessionsSource.subscribe((st) => {
    const has = st.sessions.length > 0
    if (has && !hadRoster) sweepDeadSessions()
    hadRoster = has
  })
  const offRemoved = onSessionsRemoved(() => sweepDeadSessions())
  const offCompanions = startCompanionUpkeep()
  stopRoster = () => {
    offRoster()
    offRemoved()
    offCompanions()
  }
  if (hadRoster) sweepDeadSessions()
  return stopSessionProjection
}

export function stopSessionProjection(): void {
  stopSubscription?.()
  stopSubscription = null
  stopRoster?.()
  stopRoster = null
  stopCompanionUpkeep()
  stopSessionParks()
  for (const id of [...held]) {
    held.delete(id)
    chatSources.release(id)
  }
}

let sweeping = false

export function sweepDeadSessions(): void {
  if (sweeping) return
  sweeping = true
  queueMicrotask(() => {
    sweeping = false
    if (currentSessions().length === 0) return
    useWorkbenchStore.getState().sweepRefs(sessionAlive)
  })
}

if (import.meta.hot) {
  import.meta.hot.dispose(stopSessionProjection)
}
