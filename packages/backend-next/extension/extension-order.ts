import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import type { Stage } from '@onething/contract/stages'

export class ExtensionOrderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtensionOrderError'
  }
}

export function orderByDependencies(manifests: readonly ExtensionManifest[]): string[] {
  const byId = new Map(manifests.map((m) => [m.id, m]))
  const edges = new Map<string, string[]>()
  for (const manifest of manifests) {
    for (const dependency of manifest.dependencies ?? []) {
      if (!byId.has(dependency)) throw new ExtensionOrderError(`扩展 ${manifest.id} 依赖的 ${dependency} 没有装载`)
      edges.set(dependency, [...(edges.get(dependency) ?? []), manifest.id])
    }
  }
  return topologicalOrder(manifests.map((m) => m.id), edges, '依赖')
}

export function orderForStage(manifests: readonly ExtensionManifest[], stage: Stage): string[] {
  const ids = manifests.map((m) => m.id)
  const known = new Set(ids)
  const edges = new Map<string, string[]>()
  const declared = new Set<string>()
  for (const manifest of manifests) {
    const order = manifest.stages?.[stage]
    if (!order) continue
    declared.add(manifest.id)
    for (const other of order.before ?? []) {
      if (!known.has(other)) continue
      edges.set(manifest.id, [...(edges.get(manifest.id) ?? []), other])
    }
    for (const other of order.after ?? []) {
      if (!known.has(other)) continue
      edges.set(other, [...(edges.get(other) ?? []), manifest.id])
    }
  }
  const sorted = topologicalOrder(ids, edges, `阶段 ${stage} 的先后`)
  const declaredFirst = sorted.filter((id) => declared.has(id) || touchedByDeclaration(id, edges))
  const rest = ids.filter((id) => !declaredFirst.includes(id))
  return [...declaredFirst, ...rest]
}

function touchedByDeclaration(id: string, edges: Map<string, string[]>): boolean {
  if (edges.has(id)) return true
  for (const targets of edges.values()) if (targets.includes(id)) return true
  return false
}

function topologicalOrder(ids: readonly string[], edges: Map<string, string[]>, what: string): string[] {
  const indegree = new Map(ids.map((id) => [id, 0]))
  for (const targets of edges.values()) for (const target of targets) indegree.set(target, (indegree.get(target) ?? 0) + 1)
  const ready = ids.filter((id) => indegree.get(id) === 0)
  const out: string[] = []
  while (ready.length > 0) {
    const id = ready.shift() as string
    out.push(id)
    for (const target of edges.get(id) ?? []) {
      const remaining = (indegree.get(target) ?? 0) - 1
      indegree.set(target, remaining)
      if (remaining === 0) ready.push(target)
    }
  }
  if (out.length !== ids.length) {
    const stuck = ids.filter((id) => !out.includes(id))
    throw new ExtensionOrderError(`${what}成环:${stuck.join(' → ')}`)
  }
  return out
}
