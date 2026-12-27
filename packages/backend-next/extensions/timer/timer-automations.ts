import path from 'node:path'
import { ContractError, type CommandInput } from '@onething/contract/contract-define'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { TimerCard, TimerContract } from '@onething/contract/timer'
import type { ExtensionApi, ExtensionSpace } from '@onething/backend-next/extension'
import { nextCronAt } from './timer-cron.js'
import { planTimers, type TimerEntry, type TimerSettings } from './timer-settings.js'

const TITLE_CHARS = 24
const OWN_FOLDERS_DIR = 'onething'

export interface AutomationSpace {
  readonly settings: ExtensionSpace['settings']
  readonly card: (timerId: string) => TimerCard | null
}

export type AutomationSpaceOf = (spaceId: string) => AutomationSpace

function requireText(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length === 0) throw new ContractError('TEXT_EMPTY', '要做什么是空的')
  return trimmed
}

export function requireDue(cron: string, timezone: string | undefined, now: number): void {
  const [plan] = planTimers([{ id: 'check', cron, ...(timezone === undefined ? {} : { timezone }) }])
  if (plan.schedule === null) throw new ContractError('CRON_INVALID', plan.problems.join(';'))
  if (nextCronAt(plan.schedule, now, plan.timezone) === null) throw new ContractError('CRON_INVALID', `一年内不会到点:${cron}`)
}

export function automationTitle(text: string): string {
  const [first] = text.trim().split(/[\n，,。.！!？?；;]/)
  const clause = first.trim() || text.trim()
  return clause.length > TITLE_CHARS ? `${clause.slice(0, TITLE_CHARS - 1)}…` : clause
}

export function automationFolderName(title: string): string {
  return title.replace(/[\\/:*?"<>|\s]+/g, ' ').replace(/^[. ]+|[. …]+$/g, '') || '自动化'
}

export class TimerAutomations {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly api: ExtensionApi, private readonly spaceOf: AutomationSpaceOf, private readonly home: () => string) {}

  create(input: CommandInput<TimerContract, 'create'>): Promise<TimerCard> {
    return this.inTurn(async () => {
      const text = requireText(input.text)
      requireDue(input.cron, input.timezone, this.api.clock.now())
      const sessionId = input.sessionId ?? await this.newSession(input, text)
      const space = this.spaceOf(await this.liveSpaceOf(sessionId))
      const entry: TimerEntry = {
        id: sessionId, cron: input.cron, message: { sessionId, text }, activeFrom: this.api.clock.now(),
        ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
        ...(input.proposal === undefined ? {} : { proposal: input.proposal }),
      }
      await space.settings.patch({ timers: [...timersOf(space).filter((one) => one.id !== sessionId), entry] })
      return requireCard(space, sessionId)
    })
  }

  update({ sessionId, text, cron, timezone, paused }: CommandInput<TimerContract, 'update'>): Promise<TimerCard> {
    return this.inTurn(async () => {
      const { space, entry } = await this.find(sessionId)
      const now = this.api.clock.now()
      const { timezone: oldTimezone, ...rest } = entry
      const zone = timezone === undefined ? oldTimezone : timezone ?? undefined
      const next: TimerEntry = {
        ...rest,
        cron: cron ?? entry.cron,
        ...(zone === undefined ? {} : { timezone: zone }),
        ...(text === undefined ? {} : { message: { sessionId, text: requireText(text) } }),
        ...(paused === undefined ? {} : { paused }),
        ...(cron !== undefined || timezone !== undefined || paused === false ? { activeFrom: now } : {}),
      }
      if (cron !== undefined || timezone !== undefined) requireDue(next.cron, next.timezone, now)
      await this.replace(space, sessionId, next)
      return requireCard(space, sessionId)
    })
  }

  remove(sessionId: string): Promise<boolean> {
    return this.inTurn(async () => {
      const found = this.lookup(sessionId)
      if (found === null) return false
      await this.replace(found.space, sessionId, null)
      return true
    })
  }

  pauseIfAny(sessionId: string): Promise<void> {
    return this.inTurn(async () => {
      const found = this.lookup(sessionId)
      if (found !== null && found.entry.paused !== true) await this.replace(found.space, sessionId, { ...found.entry, paused: true })
    })
  }

  async requireSpaceId(sessionId: string): Promise<string> {
    const spaceId = await this.liveSpaceOf(sessionId)
    await this.find(sessionId)
    return spaceId
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => undefined)
    return next
  }

  private async newSession(input: CommandInput<TimerContract, 'create'>, text: string): Promise<string> {
    const title = input.title ?? automationTitle(text)
    const { id } = await this.api.sessions.create({
      kind: 'coding',
      spaceId: input.spaceId ?? DEFAULT_SPACE_ID,
      title,
      workdir: input.workdir ?? await this.api.files.makeFreshDir(path.join(this.home(), OWN_FOLDERS_DIR), automationFolderName(title)),
      ...(input.settings === undefined ? {} : { settings: input.settings }),
    })
    return id
  }

  private async liveSpaceOf(sessionId: string): Promise<string> {
    const { meta } = await this.api.sessions.get(sessionId)
    if (meta.deleted) throw new ContractError('SESSION_NOT_FOUND', `会话 ${sessionId} 已删除`)
    if (meta.parentSessionId !== undefined) throw new ContractError('THREAD_NOT_ALLOWED', `会话 ${sessionId} 是线程`)
    return this.api.sessions.spaceOf(sessionId)
  }

  private async find(sessionId: string): Promise<{ readonly space: AutomationSpace; readonly entry: TimerEntry }> {
    await this.liveSpaceOf(sessionId)
    const found = this.lookup(sessionId)
    if (found === null) throw new ContractError('AUTOMATION_NOT_FOUND', `会话 ${sessionId} 没有自动化`)
    return found
  }

  private lookup(sessionId: string): { readonly space: AutomationSpace; readonly entry: TimerEntry } | null {
    const space = this.spaceOf(this.api.sessions.spaceOf(sessionId))
    const entry = timersOf(space).find((one) => one.message?.sessionId === sessionId)
    return entry === undefined ? null : { space, entry }
  }

  private async replace(space: AutomationSpace, sessionId: string, next: TimerEntry | null): Promise<void> {
    await space.settings.patch({ timers: timersOf(space).flatMap((one) => (one.message?.sessionId !== sessionId ? [one] : next === null ? [] : [next])) })
  }
}

function timersOf(space: AutomationSpace): readonly TimerEntry[] {
  return space.settings.get<TimerSettings>().timers
}

function requireCard(space: AutomationSpace, timerId: string): TimerCard {
  const card = space.card(timerId)
  if (card === null) throw new Error(`自动化 ${timerId} 写进设置了,却没有卡片`)
  return card
}
