import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import { STAGE_NAMES, type AnswerOptions, type AnswerStage, type RegisterOptions, type Stage } from '@onething/contract/stages'
import type { AnswerFn, ObserveFn, TransformFn } from './extension-host.js'
import { orderForStage } from './extension-order.js'

export interface Signed<Fn, Options extends RegisterOptions = RegisterOptions> {
  readonly fn: Fn
  readonly options: Options
}

export type SignedTransform = Signed<TransformFn<Stage>>
export type SignedObserve = Signed<ObserveFn<Stage>>
export type SignedAnswer = Signed<AnswerFn<AnswerStage>, AnswerOptions<AnswerStage>>

export interface RosterMember {
  readonly definition: { readonly manifest: ExtensionManifest }
  readonly status: string
  readonly transforms: Map<Stage, SignedTransform[]>
  readonly observes: Map<Stage, SignedObserve[]>
  readonly answers: Map<Stage, SignedAnswer[]>
}

export interface RosterEntry<Member, One> {
  readonly id: string
  readonly extension: Member
  readonly signed: One
}

interface StageLists<Member> {
  readonly transforms: readonly RosterEntry<Member, SignedTransform>[]
  readonly observes: readonly RosterEntry<Member, SignedObserve>[]
  readonly answers: readonly RosterEntry<Member, SignedAnswer>[]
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

  transforms(stage: Stage, providerId: string): StageLists<Member>['transforms'] {
    return inForce(this.lists.get(stage)?.transforms ?? [], providerId)
  }

  asksProvider(stage: Stage): boolean {
    return this.lists.get(stage)?.transforms.some(({ signed }) => !isGlobal(signed)) === true
  }

  observes(stage: Stage, providerId: string): StageLists<Member>['observes'] {
    return inForce(this.lists.get(stage)?.observes ?? [], providerId)
  }

  answers(stage: Stage, providerId: string): StageLists<Member>['answers'] {
    const answers = inForce(this.lists.get(stage)?.answers ?? [], providerId)
    return [...answers.filter(({ signed }) => isGlobal(signed)), ...answers.filter(({ signed }) => !isGlobal(signed))].reverse()
  }

  sign<One extends Signed<unknown>>(member: Member, signed: Map<Stage, One[]>, stage: Stage, one: One): () => void {
    signed.set(stage, [...(signed.get(stage) ?? []), one])
    this.rewriteFor(member)
    return () => {
      const left = signed.get(stage) ?? []
      const index = left.indexOf(one)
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
    const listed = <One>(listOf: (member: Member) => Map<Stage, One[]>) => members.flatMap(({ id, extension }) => (listOf(extension).get(stage) ?? []).map((signed) => ({ id, extension, signed })))
    return { transforms: listed((member) => member.transforms), observes: listed((member) => member.observes), answers: listed((member) => member.answers) }
  }
}

export function isGlobal({ options }: Signed<unknown>): boolean {
  return options.when === undefined
}

function inForce<Entry extends { readonly signed: Signed<unknown> }>(entries: readonly Entry[], providerId: string): readonly Entry[] {
  return entries.filter(({ signed: { options } }) => options.when === undefined || options.when.provider === providerId)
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
