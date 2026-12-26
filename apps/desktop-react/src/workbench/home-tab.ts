import { contentKindOf, refId } from './kinds'
import { CENTER_REGION } from './regions'
import { leavesOf, mapLeaf } from './tree'
import type { ContentRef } from './kinds'
import type { PaneLeafNode, PaneNode } from './tree'

function livesInCenter(ref: ContentRef): boolean {
  return contentKindOf(ref.kind)?.resident?.region === CENTER_REGION
}

export function lastHomeTabOf(leaf: PaneLeafNode): ContentRef | null {
  return leaf.tabs.find((tab) => refId(tab) === leaf.lastHome) ?? null
}

export function homeTabOf(leaf: PaneLeafNode): ContentRef | null {
  const active = leaf.tabs[leaf.active]
  if (active && livesInCenter(active)) return active
  return lastHomeTabOf(leaf) ?? leaf.tabs.find(livesInCenter) ?? null
}

export function rememberHome(tree: PaneNode): PaneNode {
  return leavesOf(tree).reduce((next, leaf) => {
    const home = homeTabOf(leaf)
    const id = home ? refId(home) : undefined
    return id === leaf.lastHome ? next : mapLeaf(next, leaf.id, (node) => ({ ...node, lastHome: id }))
  }, tree)
}
