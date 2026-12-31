import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import type { Logger } from '@onething/backend-next/logging'
import type { ExtensionTier } from './extension-health.js'

export interface NamedExtension {
  readonly id: string
  readonly name: string
}

interface ReplacementMember {
  readonly definition: { readonly manifest: ExtensionManifest }
  readonly tier: ExtensionTier
  readonly hasRoutes: boolean
}

export interface ExtensionReplacementsOptions {
  readonly members: ReadonlyMap<string, ReplacementMember>
  readonly isArriving: (id: string) => boolean
  readonly activate: (id: string) => Promise<void>
  readonly deactivate: (id: string) => Promise<void>
  readonly log: Logger
}

export class ExtensionReplacements {
  private readonly holders = new Map<string, string>()
  private work: Promise<unknown> = Promise.resolve()
  private closed = false

  constructor(private readonly options: ExtensionReplacementsOptions) {}

  close(): void {
    this.closed = true
  }

  check({ replaces = [], provides }: ExtensionManifest, launchedBy: string): NamedExtension[] {
    if (replaces.length > 0 && provides !== undefined) throw new Error('清单里 replaces 和 provides 不能一起写:写了 provides 的只在用到它的模型时才跑,换掉的那只就没人接了')
    return replaces.map((id) => {
      const target = this.options.members.get(id)
      if (target === undefined || target.tier !== 'builtin') throw new Error(`replaces 里的 ${id} 不是自带的扩展`)
      const { name } = target.definition.manifest
      if (id === launchedBy) throw new Error(`不能换掉 ${id}(${name}):扩展都靠它来跑`)
      const leaning = [...this.options.members.values()].filter(({ definition: { manifest } }) => manifest.dependencies?.includes(id)).map(({ definition: { manifest } }) => manifest.id)
      if (leaning.length > 0) throw new Error(`不能换掉 ${id}(${name}):${leaning.join('、')} 要用它`)
      if (target.hasRoutes) throw new Error(`不能换掉 ${id}(${name}):界面要用它的接口`)
      return { id, name }
    })
  }

  holderOf(id: string): NamedExtension | null {
    const holder = this.holders.get(id)
    return holder === undefined ? null : { id: holder, name: this.options.members.get(holder)?.definition.manifest.name ?? holder }
  }

  take({ id, replaces = [] }: ExtensionManifest): Promise<void> {
    return this.inOrder(async () => {
      for (const target of replaces) {
        this.holders.set(target, id)
        await this.options.deactivate(target)
      }
    })
  }

  started(id: string): Promise<void> {
    return this.inOrder(async () => {
      if (!this.holders.has(id)) return
      if (this.options.members.get(id)?.hasRoutes !== true) return this.options.deactivate(id)
      this.options.log.warn('extension cannot be replaced, it has routes', { ext: id, by: this.holders.get(id) })
      this.holders.delete(id)
    })
  }

  settle(): Promise<void> {
    return this.inOrder(async () => {
      for (const [target, holder] of [...this.holders]) {
        if (this.closed) return
        if (this.options.members.has(holder) || this.options.isArriving(holder)) continue
        const next = [...this.options.members.values()].find(({ definition: { manifest } }) => manifest.replaces?.includes(target))
        if (next !== undefined) {
          this.holders.set(target, next.definition.manifest.id)
          continue
        }
        this.holders.delete(target)
        await this.options.activate(target).catch((err: unknown) => { this.options.log.warn('replaced extension did not come back', { ext: target, err }) })
      }
    })
  }

  private inOrder(work: () => Promise<void>): Promise<void> {
    const done = this.work.then(work)
    this.work = done.catch(() => undefined)
    return done
  }
}
