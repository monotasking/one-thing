import type { ComponentType } from 'react'
import type { ProjectedMessage } from '../../data/chat-view-types'
import type { GroupedNode } from '../assemble/group'
import type { BlockCtx } from '../blocks/registry'
import type { SegmentKind, SegmentModel } from '../model/segments'


export interface SegmentGeometry {
  liveForm: 'grow' | 'fixed' | 'reserve'
  settle: 'same-height'
  shrink: 'never' | 'user-only'
}

export interface ProduceCtx {
  id: string
  live: boolean
  isLast: boolean
  thinking: boolean
}

export interface SegmentViewProps<M extends SegmentModel = SegmentModel> {
  model: M
  segmentKey: string
  ctx: BlockCtx
}

export interface SegmentDef<M extends SegmentModel = SegmentModel, N extends GroupedNode = GroupedNode> {
  kind: M['kind']
  node?: N['node']
  produce?: (node: N, ctx: ProduceCtx) => M | null
  claim?: (message: ProjectedMessage) => M | null
  View: ComponentType<SegmentViewProps<M>>
  geometry: SegmentGeometry
  prose?: (model: M) => boolean
}

export type NodeSegmentDef = SegmentDef & Required<Pick<SegmentDef, 'node' | 'produce'>>

export type SegmentOf<K extends SegmentKind> = Extract<SegmentModel, { kind: K }>

export type NodeOf<K extends GroupedNode['node']> = Extract<GroupedNode, { node: K }>

const LIVE_FORMS: readonly SegmentGeometry['liveForm'][] = ['grow', 'fixed', 'reserve']
const SHRINKS: readonly SegmentGeometry['shrink'][] = ['never', 'user-only']

export function missingGeometryAnswer(geometry: Partial<SegmentGeometry> | undefined): string | undefined {
  if (!geometry) return 'geometry'
  if (!LIVE_FORMS.includes(geometry.liveForm as SegmentGeometry['liveForm'])) return 'liveForm'
  if (geometry.settle !== 'same-height') return 'settle'
  if (!SHRINKS.includes(geometry.shrink as SegmentGeometry['shrink'])) return 'shrink'
  return undefined
}

export class SegmentRegistry {
  private readonly byKind = new Map<string, SegmentDef>()
  private readonly byNode = new Map<string, NodeSegmentDef>()

  register<M extends SegmentModel, N extends GroupedNode>(input: SegmentDef<M, N>): void {
    const def = input as unknown as SegmentDef
    if (this.byKind.has(def.kind)) {
      throw new Error(`段 kind 重复注册:${def.kind}(同一个 kind 只能有一个 def)`)
    }
    const hasNode = def.node !== undefined
    const hasClaim = def.claim !== undefined
    if (!hasNode && !hasClaim) {
      throw new Error(`段 ${def.kind} 没有产地:node 与 claim 必有其一`)
    }
    if (hasNode && hasClaim) {
      throw new Error(`段 ${def.kind} 有两个产地:node 与 claim 只许二选一`)
    }
    if (hasNode && !def.produce) {
      throw new Error(`段 ${def.kind} 认领节点 ${def.node} 却没有 produce`)
    }
    if (hasNode && this.byNode.has(def.node as string)) {
      const held = this.byNode.get(def.node as string)
      throw new Error(`节点 ${def.node} 已由段 ${held?.kind} 生产(一种节点只能有一个 def):${def.kind}`)
    }
    const missing = missingGeometryAnswer(def.geometry)
    if (missing) {
      throw new Error(`段 ${def.kind} 的几何契约少答了:${missing}(三问缺一不许注册)`)
    }
    this.byKind.set(def.kind, def)
    if (hasNode) this.byNode.set(def.node as string, def as NodeSegmentDef)
  }

  unregister(kind: string, def?: SegmentDef): void {
    const held = this.byKind.get(kind)
    if (!held) return
    if (def && held !== def) return
    this.byKind.delete(kind)
    if (held.node !== undefined && this.byNode.get(held.node) === held) this.byNode.delete(held.node)
  }

  resolve(kind: string): SegmentDef {
    const hit = this.byKind.get(kind)
    if (hit) return hit
    throw new Error(`段 kind 没有注册:${kind}(是不是漏了 import content/segments)`)
  }

  forNode(node: GroupedNode): NodeSegmentDef {
    const hit = this.byNode.get(node.node)
    if (hit) return hit
    throw new Error(`节点 ${node.node} 没有段认领(是不是漏了 import content/segments)`)
  }

  claim(message: ProjectedMessage): SegmentModel | null {
    for (const def of this.byKind.values()) {
      if (!def.claim) continue
      const claimed = def.claim(message)
      if (claimed) return claimed
    }
    return null
  }

  has(kind: string): boolean {
    return this.byKind.has(kind)
  }

  kinds(): readonly string[] {
    return [...this.byKind.keys()]
  }
}

const registry = new SegmentRegistry()

export interface ImportMetaHot {
  dispose(cb: () => void): void
}

export function registerSegment<M extends SegmentModel, N extends GroupedNode>(
  def: SegmentDef<M, N>,
  hot?: ImportMetaHot,
): void {
  registry.register(def)
  hot?.dispose(() => registry.unregister(def.kind, def as unknown as SegmentDef))
}

export function unregisterSegment(kind: string, def?: SegmentDef): void {
  registry.unregister(kind, def)
}

export function resolveSegment(kind: SegmentKind | string): SegmentDef {
  return registry.resolve(kind)
}

export function segmentDefForNode(node: GroupedNode): NodeSegmentDef {
  return registry.forNode(node)
}

export function claimSegment(message: ProjectedMessage): SegmentModel | null {
  return registry.claim(message)
}

export function isSegmentRegistered(kind: string): boolean {
  return registry.has(kind)
}

export function registeredSegmentKinds(): readonly string[] {
  return registry.kinds()
}
