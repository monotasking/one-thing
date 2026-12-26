import { CENTER_REGION } from '../workbench/regions'
import { flattenContent, refId } from '../workbench/kinds'
import { lastHomeTabOf } from '../workbench/home-tab'
import { findLeaf, leavesOf } from '../workbench/tree'
import type { ContentRef } from '../workbench/kinds'
import type { PaneLeafNode, PaneNode } from '../workbench/tree'


export const SESSION_KIND = 'session'

export const NEW_SESSION_KEY = 'new'
export const NEW_AUTOMATION_SESSION_KEY = 'new-automation'
export const NEW_AUTOMATION_REF: ContentRef = { kind: SESSION_KIND, key: NEW_AUTOMATION_SESSION_KEY }

export function isNewAutomationRef(ref: ContentRef): boolean {
  return ref.kind === SESSION_KIND && ref.key === NEW_AUTOMATION_SESSION_KEY
}

export function sessionRefOf(sessionId: string): ContentRef {
  return { kind: SESSION_KIND, key: sessionId || NEW_SESSION_KEY }
}

export function sessionRefIdOf(sessionId: string): string {
  return refId(sessionRefOf(sessionId))
}

export function sessionIdOfRef(ref: ContentRef): string | null {
  if (ref.kind !== SESSION_KIND) return null
  return ref.key === NEW_SESSION_KEY || isNewAutomationRef(ref) ? '' : ref.key
}

export function leafSessionTabOf(leaf: PaneLeafNode): ContentRef | null {
  const inActive = activeSessionTabOf(leaf)
  if (inActive) return inActive
  const last = lastHomeTabOf(leaf)
  for (const tab of last ? [last, ...leaf.tabs] : leaf.tabs) {
    const found = flattenContent(tab).find((r) => sessionIdOfRef(r) !== null)
    if (found) return found
  }
  return null
}

export function leafSessionOf(leaf: PaneLeafNode): string | null {
  const tab = leafSessionTabOf(leaf)
  return tab === null ? null : sessionIdOfRef(tab)
}

function activeSessionTabOf(leaf: PaneLeafNode): ContentRef | null {
  const active = leaf.tabs[leaf.active]
  return active ? (flattenContent(active).find((r) => sessionIdOfRef(r) !== null) ?? null) : null
}

export function leafShowsSession(
  regions: Readonly<Record<string, PaneNode>>,
  leafId: string | null,
): boolean {
  const leaf = leafOf(regions, leafId)
  return leaf !== null && activeSessionTabOf(leaf) !== null
}

export function currentSessionOf(
  regions: Readonly<Record<string, PaneNode>>,
  focusLeafId: string | null,
): string {
  const focused = leafOf(regions, focusLeafId)
  if (focused) {
    const inCenter = findLeaf(regions[CENTER_REGION], focused.id) !== null
    const mine = inCenter || leafShowsSession(regions, focusLeafId) ? leafSessionOf(focused) : null
    if (mine !== null) return mine
  }
  for (const region of regionReadOrder(regions)) {
    const tree = regions[region]
    if (!tree) continue
    for (const leaf of leavesOf(tree)) {
      const id = leafSessionOf(leaf)
      if (id !== null) return id
    }
  }
  return ''
}

export function sessionShownIn(
  regions: Readonly<Record<string, PaneNode>>,
  sessionId: string,
): boolean {
  if (!sessionId) return false
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) {
      const tab = activeSessionTabOf(leaf)
      if (tab !== null && sessionIdOfRef(tab) === sessionId) return true
    }
  }
  return false
}

export function openSessionIdsIn(
  regions: Readonly<Record<string, PaneNode>>,
  hidden: readonly { ref: ContentRef }[],
): string[] {
  const out = new Set<string>()
  const take = (ref: ContentRef) => {
    for (const part of flattenContent(ref)) {
      const id = sessionIdOfRef(part)
      if (id) out.add(id)
    }
  }
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) for (const tab of leaf.tabs) take(tab)
  }
  for (const entry of hidden) take(entry.ref)
  return [...out]
}

export function sessionRefAlive(ref: ContentRef, liveIds: ReadonlySet<string>): boolean {
  const parts = flattenContent(ref)
  if (parts.length > 1) return parts.every((part) => sessionRefAlive(part, liveIds))
  const id = sessionIdOfRef(ref)
  if (id === null) return true
  if (id === '') return true
  return liveIds.has(id)
}

function leafOf(
  regions: Readonly<Record<string, PaneNode>>,
  leafId: string | null,
): PaneLeafNode | null {
  if (!leafId) return null
  for (const tree of Object.values(regions)) {
    const leaf = findLeaf(tree, leafId)
    if (leaf) return leaf
  }
  return null
}

export function regionReadOrder(regions: Readonly<Record<string, PaneNode>>): string[] {
  const rest = Object.keys(regions).filter((region) => region !== CENTER_REGION).sort()
  return [CENTER_REGION, ...rest]
}
