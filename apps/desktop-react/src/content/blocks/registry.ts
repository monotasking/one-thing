import type { ComponentType } from 'react'
import type { BlockModel, BlockKind } from '../model/blocks'
import { SOURCE_FALLBACK_KIND } from '../model/blocks'
import { missingStreamAnswer, type BlockCommit, type BlockStreamContract } from './stream/contract'


export interface BlockCtx {
  messageId: string
  streaming: boolean
  sessionId?: string
  baseDir?: string
}

export type BlockActionVerb = 'copy' | 'download' | 'view-source' | 'zoom' | 'run'

export type SvgSource = () => string | undefined

export type ImageSource = () => { src: string; alt: string } | undefined

export type BlockAction =
  | { verb: 'copy'; what: 'markdown' | 'csv' | 'source' | 'column' | 'row'; text: string }
  | { verb: 'download'; what: 'csv' | 'markdown' | 'png' | 'svg'; filename: string; svg?: SvgSource; text?: string }
  | { verb: 'view-source' }
  | { verb: 'zoom'; svg?: SvgSource; image?: ImageSource }
  | { verb: 'run'; shell: 'bash'; script: string }

export interface BlockChrome {
  id?: string
  meta?: string
  title?: string
  stat?: { add: number; del: number }
}

export interface BlockDef<M extends BlockModel = BlockModel> {
  kind: M['kind']
  presentation: 'object' | 'flow'
  Component: ComponentType<{ model: M; ctx: BlockCtx }>
  chrome?: (model: M) => BlockChrome
  actions?: (model: M, ctx: BlockCtx) => BlockAction[]
  frontActions?: 1 | 2
  eave?: 'bar' | 'hover'
  flush?: boolean
  fullHeight?: boolean
  stream: BlockStreamContract
  loader?: () => Promise<unknown>
}

export class BlockRegistry {
  private readonly defs = new Map<string, BlockDef>()

  register<M extends BlockModel>(def: BlockDef<M>): void {
    if (this.defs.has(def.kind)) {
      throw new Error(`块 kind 重复注册:${def.kind}(同一个 kind 只能有一个渲染器)`)
    }
    const missing = missingStreamAnswer(def.stream)
    if (missing) {
      throw new Error(`块 ${def.kind} 的流式契约少答了:${missing}(五问缺一不许注册)`)
    }
    this.defs.set(def.kind, def as unknown as BlockDef)
  }

  unregister(kind: string, def?: BlockDef): void {
    const held = this.defs.get(kind)
    if (!held) return
    if (def && held !== def) return
    this.defs.delete(kind)
  }

  resolve(kind: string): BlockDef {
    const hit = this.defs.get(kind)
    if (hit) return hit
    const fallback = this.defs.get(SOURCE_FALLBACK_KIND)
    if (!fallback) {
      throw new Error(`块注册表还没装:${SOURCE_FALLBACK_KIND} 缺席(是不是漏了 import ./blocks)`)
    }
    return fallback
  }

  has(kind: string): boolean {
    return this.defs.has(kind)
  }

  commitPolicies(): readonly { kind: string; commit: BlockCommit }[] {
    const out: { kind: string; commit: BlockCommit }[] = []
    for (const def of this.defs.values()) {
      if (def.stream.commit) out.push({ kind: def.kind, commit: def.stream.commit })
    }
    return out
  }
}

const registry = new BlockRegistry()

export function registerBlock<M extends BlockModel>(def: BlockDef<M>, hot?: ImportMetaHot): void {
  registry.register(def)
  hot?.dispose(() => registry.unregister(def.kind, def as unknown as BlockDef))
}

export interface ImportMetaHot {
  dispose(cb: () => void): void
}

export function unregisterBlock(kind: string, def?: BlockDef): void {
  registry.unregister(kind, def)
}

export function resolveBlock(kind: BlockKind | string): BlockDef {
  return registry.resolve(kind)
}

export function isBlockRegistered(kind: string): boolean {
  return registry.has(kind)
}

export function blockCommitPolicies(): readonly { kind: string; commit: BlockCommit }[] {
  return registry.commitPolicies()
}

export type { BlockStreamContract } from './stream/contract'
