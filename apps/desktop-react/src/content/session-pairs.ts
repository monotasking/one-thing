import { useMemo } from 'react'
import { parseRefId, partsOfContent, refId } from '../workbench/kinds'
import { leavesOf, seatOfRefIn } from '../workbench/tree'
import { useWorkbenchStore } from '../workbench/store'
import { sessionIdOfRef } from './session-ref'
import type { ContentRef } from '../workbench/kinds'
import type { PaneNode } from '../workbench/tree'


export function sessionPairIdsOf(ref: ContentRef): readonly [string, string] | null {
  const parts = partsOfContent(ref)
  if (!parts || parts.length !== 2) return null
  const left = sessionIdOfRef(parts[0])
  const right = sessionIdOfRef(parts[1])
  if (left === null || right === null || left === '' || right === '') return null
  return [left, right]
}

export function sessionPairRefOfRowId(rowId: string): ContentRef | null {
  const ref = parseRefId(rowId)
  return ref && sessionPairIdsOf(ref) ? ref : null
}

export interface SessionPairEntry {
  readonly ref: ContentRef
  readonly refId: string
  readonly ids: readonly [string, string]
}

export function sessionGroupIdsOfRowId(rowId: string): readonly [string, string] | null {
  const ref = sessionPairRefOfRowId(rowId)
  return ref ? sessionPairIdsOf(ref) : null
}

export function sessionPairsOf(regions: Readonly<Record<string, PaneNode>>): SessionPairEntry[] {
  const seen = new Set<string>()
  const out: SessionPairEntry[] = []
  const take = (ref: ContentRef) => {
    const ids = sessionPairIdsOf(ref)
    if (!ids) return
    const id = refId(ref)
    if (seen.has(id)) return
    seen.add(id)
    out.push({ ref, refId: id, ids })
  }
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) for (const tab of leaf.tabs) take(tab)
  }
  return out
}

export function useSessionPairs(): readonly SessionPairEntry[] {
  const regions = useWorkbenchStore((st) => st.regions)
  return useMemo(() => sessionPairsOf(regions), [regions])
}

export function unmergeSessionPair(id: string): void {
  const store = useWorkbenchStore.getState()
  const seat = seatOfRefIn(store.regions, id)
  if (seat) store.unpairAt(seat.leafId, seat.index)
}
