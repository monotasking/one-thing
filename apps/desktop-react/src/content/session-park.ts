import { flattenContent, refId } from '../workbench/kinds'
import { leavesOf } from '../workbench/tree'
import { keptContentLeafIds, resetKeptContents, setKeptContents } from '../workbench/kept-contents'
import { onSessionsDeleted } from '../data/sessions-source'
import { sessionIdOfRef } from './session-ref'
import type { ContentRef } from '../workbench/kinds'
import type { PaneNode } from '../workbench/tree'


export const SESSION_VIEW_PARK_LIMIT = 3

const parks = new Map<string, ContentRef[]>()

function publish(leafId: string): void {
  const list = parks.get(leafId)
  if (!list || list.length === 0) {
    parks.delete(leafId)
    setKeptContents(leafId, [])
    return
  }
  setKeptContents(leafId, [...list])
}

function parkable(ref: ContentRef | null | undefined): boolean {
  if (!ref) return false
  const id = sessionIdOfRef(ref)
  return typeof id === 'string' && id !== ''
}

export function parkSessionSwap(
  leafId: string,
  outgoing: ContentRef | null | undefined,
  incoming: ContentRef | null | undefined,
): void {
  ensureRosterHook()
  const list = parks.get(leafId) ?? []
  const drop = new Set<string>()
  if (incoming) drop.add(refId(incoming))
  if (parkable(outgoing)) drop.add(refId(outgoing as ContentRef))
  const next = list.filter((ref) => !drop.has(refId(ref)))
  if (parkable(outgoing)) next.unshift(outgoing as ContentRef)
  next.length = Math.min(next.length, SESSION_VIEW_PARK_LIMIT)
  parks.set(leafId, next)
  publish(leafId)
}

export function reconcileSessionParks(regions: Readonly<Record<string, PaneNode>>): void {
  if (parks.size === 0 && keptContentLeafIds().length === 0) return
  const liveLeaves = new Set<string>()
  const tabbed = new Set<string>()
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) {
      liveLeaves.add(leaf.id)
      for (const tab of leaf.tabs) for (const part of flattenContent(tab)) tabbed.add(refId(part))
    }
  }
  for (const leafId of [...parks.keys()]) {
    if (!liveLeaves.has(leafId)) {
      parks.delete(leafId)
      setKeptContents(leafId, [])
      continue
    }
    const list = parks.get(leafId) as ContentRef[]
    const next = list.filter((ref) => !tabbed.has(refId(ref)))
    if (next.length !== list.length) parks.set(leafId, next)
    publish(leafId)
  }
  for (const leafId of keptContentLeafIds()) {
    if (!parks.has(leafId)) setKeptContents(leafId, [])
  }
}

export function parkedSessionIds(): string[] {
  const out = new Set<string>()
  for (const list of parks.values()) {
    for (const ref of list) {
      const id = sessionIdOfRef(ref)
      if (id) out.add(id)
    }
  }
  return [...out]
}

export function parkedSessionIdsOf(leafId: string): readonly string[] {
  return (parks.get(leafId) ?? []).map((ref) => sessionIdOfRef(ref) ?? '')
}

function forgetParkedSessions(sessionIds: readonly string[]): void {
  const dead = new Set(sessionIds)
  for (const [leafId, list] of [...parks.entries()]) {
    const next = list.filter((ref) => !dead.has(sessionIdOfRef(ref) ?? ''))
    if (next.length === list.length) continue
    parks.set(leafId, next)
    publish(leafId)
  }
}

let stopRoster: (() => void) | undefined
function ensureRosterHook(): void {
  if (stopRoster) return
  stopRoster = onSessionsDeleted(forgetParkedSessions)
}

export function clearSessionParks(): void {
  parks.clear()
  resetKeptContents()
}

export function stopSessionParks(): void {
  clearSessionParks()
  stopRoster?.()
  stopRoster = undefined
}

if (import.meta.hot) import.meta.hot.dispose(stopSessionParks)
