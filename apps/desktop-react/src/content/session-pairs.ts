import { parseRefId, partsOfContent, refId } from '../workbench/kinds'
import { leavesOf } from '../workbench/tree'
import { CENTER_REGION } from '../workbench/regions'
import { leafSessionOf, sessionIdOfRef } from './session-ref'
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
  readonly kind: 'pair' | 'split'
  readonly ref: ContentRef | null
  readonly refId: string
  readonly ids: readonly [string, string]
}

const SPLIT_PREFIX = 'split:'
const splitRefIdOf = (a: string, b: string): string => `${SPLIT_PREFIX}${a}|${b}`

export function sessionSplitIdsOfRowId(rowId: string): readonly [string, string] | null {
  if (!rowId.startsWith(SPLIT_PREFIX)) return null
  const rest = rowId.slice(SPLIT_PREFIX.length)
  const at = rest.indexOf('|')
  if (at <= 0 || at === rest.length - 1) return null
  return [rest.slice(0, at), rest.slice(at + 1)]
}

export function sessionGroupIdsOfRowId(rowId: string): readonly [string, string] | null {
  const split = sessionSplitIdsOfRowId(rowId)
  if (split) return split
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
    out.push({ kind: 'pair', ref, refId: id, ids })
  }
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) for (const tab of leaf.tabs) take(tab)
  }
  return out
}

export function sessionSplitGroupEntryOf(ids: readonly [string, string]): SessionPairEntry {
  return { kind: 'split', ref: null, refId: splitRefIdOf(ids[0], ids[1]), ids }
}

export function sessionSplitGroupOf(regions: Readonly<Record<string, PaneNode>>): SessionPairEntry | null {
  const center = regions[CENTER_REGION]
  if (!center) return null
  const leaves = leavesOf(center)
  if (leaves.length !== 2) return null
  const left = leafSessionOf(leaves[0])
  const right = leafSessionOf(leaves[1])
  if (left === null || right === null || left === '' || right === '' || left === right) return null
  return sessionSplitGroupEntryOf([left, right])
}

export function sessionGroupsOf(
  regions: Readonly<Record<string, PaneNode>>,
  stored: readonly { readonly ids: readonly [string, string] }[] = [],
): SessionPairEntry[] {
  const groups = sessionPairsOf(regions)
  const add = (entry: SessionPairEntry) => {
    if (groups.some((group) => group.ids.some((id) => entry.ids.includes(id)))) return
    groups.push(entry)
  }
  const current = sessionSplitGroupOf(regions)
  if (current) add(current)
  for (const group of stored) {
    if (!Array.isArray(group.ids) || group.ids.length !== 2) continue
    add(sessionSplitGroupEntryOf(group.ids))
  }
  return groups
}

