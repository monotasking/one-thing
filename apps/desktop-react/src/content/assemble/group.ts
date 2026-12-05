import type { AnchoredNode } from './anchor'
import type { ProjectedToolCall } from '../model/segments'

export type GroupedNode =
  | Exclude<AnchoredNode, { node: 'tool' }>
  | { node: 'tool-group'; calls: ProjectedToolCall[] }
  | { node: 'research'; calls: ProjectedToolCall[] }

function splitsToolGroup(node: Exclude<AnchoredNode, { node: 'tool' }>): boolean {
  if (node.node === 'reasoning') return false
  if (node.node === 'text') return node.text.trim() !== ''
  return true
}

export function groupNodes(nodes: readonly AnchoredNode[]): GroupedNode[] {
  const out: GroupedNode[] = []
  let open: ProjectedToolCall[] | null = null
  for (const node of nodes) {
    if (node.node === 'tool') {
      if (open) {
        open.push(node.call)
      } else {
        open = [node.call]
        out.push({ node: 'tool-group', calls: open })
      }
      continue
    }
    if (splitsToolGroup(node)) open = null
    out.push(node)
  }
  return out
}

export function endsWithThinking(nodes: readonly { node: string }[]): boolean {
  return nodes[nodes.length - 1]?.node === 'reasoning'
}

export function holdsLastNode(node: GroupedNode, last: AnchoredNode | undefined): boolean {
  if (last === undefined) return false
  if (last.node === 'tool') return 'calls' in node && node.calls.includes(last.call)
  return node === last
}
