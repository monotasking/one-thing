import type { ContributedChange, ContributeQuestion } from '@onething/contract/contribution'
import type { Clock } from '@onething/backend-next/clock'
import type { ContributeOutcome, Contributor, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import { hashOf } from './session-task-hash.js'

export const CONTRIBUTE_WAIT_MS = 1_000
const ROUNDS_IN_A_ROW = 5

export interface Contribution {
  readonly by: string
  readonly name: string
  readonly change: ContributedChange
}

export interface SessionContributionsOptions {
  readonly stages: { contributors(chosenProvider: () => string): readonly Contributor[]; arriving(): Promise<unknown> | null; notYetArrived(): readonly string[] }
  readonly chosenProvider: () => string
  readonly question: () => ContributeQuestion
  readonly onAnswered: () => void
  readonly clock: Clock
  readonly log: Logger
}

interface Standing {
  readonly change: ContributedChange | null
  readonly answered: string | null
  readonly refused: string | null
}

interface Due {
  readonly contributor: Contributor
  readonly question: ContributeQuestion
  readonly key: string
}

const NEVER_ASKED: Standing = { change: null, answered: null, refused: null }

export class SessionContributions {
  private readonly standings = new WeakMap<object, Standing>()
  private readonly closing = new AbortController()
  private asking: Promise<void> | null = null

  constructor(private readonly options: SessionContributionsOptions) {}

  current(): readonly Contribution[] {
    return this.contributors().flatMap((contributor) => {
      const { change } = this.standingOf(contributor)
      return change === null || Object.keys(change).length === 0 ? [] : [{ by: contributor.by, name: contributor.name, change }]
    })
  }

  missing(): readonly string[] {
    const silent = this.contributors().filter((contributor) => this.standingOf(contributor).change === null).map(({ name }) => name)
    return [...new Set([...silent, ...this.options.stages.notYetArrived()])]
  }

  refresh(): void {
    if (this.contributors().length > 0) void this.ask(false)
  }

  needsWait(): boolean {
    return this.contributors().length > 0 || this.options.stages.arriving() !== null
  }

  async latest(stop: AbortSignal): Promise<void> {
    if (stop.aborted) return
    const parting: { leave: () => void } = { leave: () => undefined }
    const left = new Promise<void>((resolve) => { parting.leave = resolve })
    const cancel = this.options.clock.setTimeout(parting.leave, CONTRIBUTE_WAIT_MS)
    stop.addEventListener('abort', parting.leave, { once: true })
    try {
      await Promise.race([this.upToDate(), left])
    } finally {
      cancel()
      stop.removeEventListener('abort', parting.leave)
    }
  }

  close(): void {
    this.closing.abort()
  }

  private async upToDate(): Promise<void> {
    await this.options.stages.arriving()
    await this.asking
    await this.ask(true)
  }

  private ask(again: boolean): Promise<void> {
    if (this.closing.signal.aborted) return Promise.resolve()
    this.asking ??= this.askWhileDue(again)
    return this.asking
  }

  private async askWhileDue(again: boolean): Promise<void> {
    await Promise.resolve()
    try {
      for (let [due, round] = [this.due(again), 1]; due.length > 0 && round <= ROUNDS_IN_A_ROW && !this.closing.signal.aborted; [due, round] = [this.due(false), round + 1]) {
        const answered = await Promise.all(due.map((one) => this.askOne(one)))
        if (answered.includes(true)) this.options.onAnswered()
      }
    } catch (err) {
      this.options.log.warn('contributions could not be refreshed', { err })
    } finally {
      this.asking = null
    }
  }

  private contributors(): readonly Contributor[] {
    return this.options.stages.contributors(this.options.chosenProvider)
  }

  private due(again: boolean): Due[] {
    const contributors = this.contributors()
    if (contributors.length === 0) return []
    const asked = this.options.question()
    return contributors.flatMap((contributor) => {
      const question = { ...asked, ext: Object.hasOwn(asked.ext, contributor.by) ? { [contributor.by]: asked.ext[contributor.by] } : {} }
      const key = `${hashOf(question)}#${contributor.changesFor(asked.identity.id)}`
      const { answered, refused } = this.standingOf(contributor)
      return answered === key || (refused === key && !again) ? [] : [{ contributor, question, key }]
    })
  }

  private async askOne({ contributor, question, key }: Due): Promise<boolean> {
    const { identity, settings: { providerId } } = question
    const context: StageContext = { sessionId: identity.id, spaceId: identity.spaceId, runId: null, providerId, signal: this.closing.signal, log: this.options.log }
    const outcome: ContributeOutcome = await contributor.ask(question, context)
    this.standings.set(contributor.registration, outcome.kind === 'ok' ? { change: outcome.change, answered: key, refused: null } : { ...this.standingOf(contributor), refused: key })
    return outcome.kind === 'ok'
  }

  private standingOf({ registration }: Contributor): Standing {
    return this.standings.get(registration) ?? NEVER_ASKED
  }
}
