import type { BlockModel } from '../../model/blocks'
import { isStructuralEvent, type BlockEvent, type BlockId } from './events'


export interface BlockNode {
  readonly id: BlockId
  readonly kind: string
  readonly model?: BlockModel
  readonly closed: boolean
  readonly children?: readonly BlockNode[]
}

interface Rec {
  id: BlockId
  kind: string
  committed?: BlockModel
  tail?: BlockModel
  closed: boolean
  container: boolean
  children: Rec[]
}

const ENFORCE = (() => {
  try {
    return import.meta.env?.MODE === 'test'
  } catch {
    return false
  }
})()

export class BlockStreamMachine {
  private roots: Rec[] = []
  private stack: Rec[] = []
  private readonly live = new Map<BlockId, Rec>()
  private readonly retired = new Set<BlockId>()
  private snapshotCache?: readonly BlockNode[]

  violations = 0
  revivals = 0
  lastStructuralOps = 0

  applyAll(events: readonly BlockEvent[]): void {
    let structural = 0
    for (const event of events) {
      if (this.apply(event) && isStructuralEvent(event)) structural += 1
    }
    this.lastStructuralOps = structural
  }

  apply(event: BlockEvent): boolean {
    switch (event.op) {
      case 'open':
      case 'open-container': {
        if (this.live.has(event.id)) return this.illegal(`同号共存:${event.id}`)
        if (this.retired.has(event.id)) this.revivals += 1
        const rec: Rec = {
          id: event.id,
          kind: event.kind,
          ...(event.op === 'open' ? { committed: event.model } : {}),
          closed: false,
          container: event.op === 'open-container',
          children: [],
        }
        this.live.set(event.id, rec)
        this.currentList().push(rec)
        if (rec.container) this.stack.push(rec)
        return this.changed()
      }

      case 'append': {
        const rec = this.openLeaf(event.id)
        if (!rec) return false
        rec.committed = event.model
        rec.tail = undefined
        return this.changed()
      }

      case 'tail': {
        const rec = this.openLeaf(event.id)
        if (!rec) return false
        rec.tail = event.model
        return this.changed()
      }

      case 'close': {
        const rec = this.find(event.id)
        if (!rec) return this.illegal(`关一块不存在的:${event.id}`)
        if (rec.container) return this.illegal(`容器要用 close-container 关:${event.id}`)
        if (rec.closed) return this.illegal(`重复关块:${event.id}`)
        if (rec.tail !== undefined) {
          rec.committed = rec.tail
          rec.tail = undefined
        }
        rec.closed = true
        return this.changed()
      }

      case 'retract': {
        if (this.stack[this.stack.length - 1]?.id === event.id) this.stack.pop()
        const list = this.currentList()
        const last = list[list.length - 1]
        if (!last || last.id !== event.id) {
          return this.illegal(`撤回的不是末块:${event.id}`)
        }
        if (last.closed) return this.illegal(`撤回已关的块:${event.id}`)
        list.pop()
        this.forget(last)
        return this.changed()
      }

      case 'close-container': {
        const top = this.stack[this.stack.length - 1]
        if (!top) return this.illegal('容器栈是空的,关不了')
        if (top.id !== event.id) return this.illegal(`关的不是栈顶容器:${event.id}`)
        this.stack.pop()
        top.closed = true
        return this.changed()
      }
    }
  }

  snapshot(): readonly BlockNode[] {
    if (!this.snapshotCache) this.snapshotCache = this.roots.map(toNode)
    return this.snapshotCache
  }

  openIds(): BlockId[] {
    const out: BlockId[] = []
    walk(this.roots, (rec) => {
      if (!rec.closed) out.push(rec.id)
    })
    return out
  }

  has(id: BlockId): boolean {
    return this.find(id) !== undefined
  }

  private currentList(): Rec[] {
    const top = this.stack[this.stack.length - 1]
    return top ? top.children : this.roots
  }

  private openLeaf(id: BlockId): Rec | undefined {
    const rec = this.find(id)
    if (!rec) {
      this.illegal(`收不到人:${id}`)
      return undefined
    }
    if (rec.closed) {
      this.illegal(`关了的块还在长:${id}`)
      return undefined
    }
    return rec
  }

  private find(id: BlockId): Rec | undefined {
    return this.live.get(id)
  }

  private forget(rec: Rec): void {
    this.live.delete(rec.id)
    this.retired.add(rec.id)
    if (rec.container) for (const child of rec.children) this.forget(child)
  }

  private changed(): true {
    this.snapshotCache = undefined
    return true
  }

  private illegal(why: string): false {
    this.violations += 1
    if (ENFORCE) throw new Error(`[block-stream] 违法事件:${why}`)
    return false
  }
}

function toNode(rec: Rec): BlockNode {
  return rec.container
    ? { id: rec.id, kind: rec.kind, closed: rec.closed, children: rec.children.map(toNode) }
    : { id: rec.id, kind: rec.kind, model: rec.tail ?? rec.committed, closed: rec.closed }
}

function walk(list: readonly Rec[], visit: (rec: Rec) => void): void {
  for (const rec of list) {
    visit(rec)
    if (rec.container) walk(rec.children, visit)
  }
}
