import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import { STAGE_NAMES, type Stage } from '@onething/contract/stages'
import type { ObserveFn, TransformFn } from './extension-host.js'
import { orderForStage } from './extension-order.js'

export interface RosterMember {
  readonly definition: { readonly manifest: ExtensionManifest }
  readonly status: string
  readonly transforms: Map<Stage, TransformFn<Stage>[]>
  readonly observes: Map<Stage, ObserveFn<Stage>[]>
}

export interface RosterEntry<Member, Fn> {
  readonly id: string
  readonly extension: Member
  readonly fn: Fn
}

interface StageLists<Member> {
  readonly transforms: readonly RosterEntry<Member, TransformFn<Stage>>[]
  readonly observes: readonly RosterEntry<Member, ObserveFn<Stage>>[]
}

export class StageRoster<Member extends RosterMember> {
  private order: ReadonlyMap<Stage, readonly string[]> = new Map()
  private lists: ReadonlyMap<Stage, StageLists<Member>> = new Map()

  constructor(private readonly memberOf: (id: string) => Member | undefined) {}

  arrange(manifests: readonly ExtensionManifest[]): void {
    this.order = new Map(STAGE_NAMES.map((stage) => [stage, orderForStage(manifests, stage)]))
    this.rewrite()
  }

  rewrite(): void {
    this.lists = new Map(STAGE_NAMES.map((stage) => [stage, this.listsOf(stage)]))
  }

  transforms(stage: Stage): StageLists<Member>['transforms'] {
    return this.lists.get(stage)?.transforms ?? []
  }

  observes(stage: Stage): StageLists<Member>['observes'] {
    return this.lists.get(stage)?.observes ?? []
  }

  sign<Fn>(member: Member, signed: Map<Stage, Fn[]>, stage: Stage, fn: Fn): () => void {
    signed.set(stage, [...(signed.get(stage) ?? []), fn])
    this.rewriteFor(member)
    return () => {
      const left = signed.get(stage) ?? []
      const index = left.indexOf(fn)
      if (index < 0) return
      signed.set(stage, [...left.slice(0, index), ...left.slice(index + 1)])
      this.rewriteFor(member)
    }
  }

  private rewriteFor(member: Member): void {
    if (member.status === 'active') this.rewrite()
  }

  private listsOf(stage: Stage): StageLists<Member> {
    const members = (this.order.get(stage) ?? []).flatMap((id) => {
      const extension = this.memberOf(id)
      return extension?.status === 'active' ? [{ id, extension }] : []
    })
    const listed = <Fn>(signed: (member: Member) => Map<Stage, Fn[]>) => members.flatMap(({ id, extension }) => (signed(extension).get(stage) ?? []).map((fn) => ({ id, extension, fn })))
    return { transforms: listed((member) => member.transforms), observes: listed((member) => member.observes) }
  }
}

export class ChangeCount {
  private everywhere = 0
  private readonly inSession = new Map<string, number>()

  add(sessionId: string | undefined): void {
    if (sessionId === undefined) this.everywhere += 1
    else this.inSession.set(sessionId, (this.inSession.get(sessionId) ?? 0) + 1)
  }

  for(sessionId: string): string {
    return `${this.everywhere}.${this.inSession.get(sessionId) ?? 0}`
  }
}
