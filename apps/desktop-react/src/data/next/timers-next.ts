import type { ContractClient } from '@onething/client-next/client-next-client'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import { timerContract, type TimerCard, type TimerContract } from '@onething/contract/timer'
import { createMutation, createQueryFamily, type Mutation, type Query, type QueryFamily } from '../kernel'
import type { TimerEntry, TimersBackend, TimerView } from '../timers-backend'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **定时器的新后端那一套**(10-26;接缝 `../timers-backend.ts`)。
 *
 *  · **读**:`timer.list({ spaceId })`(下次到点、问题、配没配流程)× `settings.get('timer', spaceId)`(那张原表,取流程的标题);
 *  · **写**:`settings.patch` 那一节的 `timers` 一格(整张表,按工作区);
 *  · **对账**:`settings.changed`(`timer` 那一节)→ 那个工作区;流程起了(全局流里 `job/created` 那条记录)→ 所有格(「最近一次」
 *    会变);最早那条到点之后一拍 → 所有格(下次到点往后挪了);流重新接上那一拍 → 所有格。第一次取数时才订,`close()` 退订、
 *    掐掉等着到点的那一拍。
 */

export type NextTimersFeed = Pick<NextStream, 'onSignal' | 'onReady' | 'onJob'>

export interface NextTimersDeps {
  readonly timer: () => Promise<ContractClient<TimerContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextTimersFeed
  readonly now: () => number
}

const DEFAULT_DEPS: NextTimersDeps = { timer: () => nextApi(timerContract), settings: () => nextApi(settingsContract), stream: nextStream, now: () => Date.now() }

const SECTION = 'timer'
/** 到点之后多等这么久再问(后端那一拍记完、排好下一次)。 */
const AFTER_DUE_MS = 1500

export function entriesOf(value: Readonly<Record<string, unknown>>): TimerEntry[] {
  const raw = value.timers
  if (!Array.isArray(raw)) return []
  return raw.filter((one): one is TimerEntry => typeof one === 'object' && one !== null && typeof (one as { id?: unknown }).id === 'string' && typeof (one as { cron?: unknown }).cron === 'string')
}

function workflowTitleOf(entry: TimerEntry | undefined): string | null {
  const workflow = entry?.workflow as { title?: unknown } | undefined
  if (!workflow) return null
  return typeof workflow.title === 'string' ? workflow.title : ''
}

export function timerViewsOf(cards: readonly TimerCard[], entries: readonly TimerEntry[]): TimerView[] {
  return cards.map((card, index) => {
    const entry = entries[index]?.id === card.id ? entries[index] : entries.find((one) => one.id === card.id)
    return {
      id: card.id,
      cron: card.cron,
      timezone: card.timezone,
      nextAt: card.nextAt,
      problems: card.problems,
      workflowTitle: card.workflow ? workflowTitleOf(entry) ?? '' : null,
    }
  })
}

export class NextTimersBackend implements TimersBackend {
  readonly #deps: NextTimersDeps
  readonly #views: QueryFamily<readonly TimerView[]>
  readonly save: Mutation<{ readonly spaceId: string; readonly entries: readonly TimerEntry[] }, void>
  #offs: Array<() => void> | undefined
  #due: ReturnType<typeof setTimeout> | undefined

  constructor(deps: NextTimersDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#views = createQueryFamily<readonly TimerView[]>('timers.next.views', async (ctx) => {
      this.#listen()
      const [listed, entries] = await Promise.all([(await deps.timer()).queries.list({ spaceId: ctx.key }), this.entries(ctx.key)])
      const views = timerViewsOf(listed.timers, entries)
      this.#armDue(views)
      return views
    })
    this.save = createMutation('timers.next.save', {
      key: (input) => input.spaceId,
      run: async (input) => {
        await (await deps.settings()).commands.patch({ id: SECTION, spaceId: input.spaceId, patch: { timers: input.entries } })
      },
      settle: (_result, input) => this.#views.invalidate(input.spaceId),
    })
  }

  timers(spaceId: string): Query<readonly TimerView[]> {
    return this.#views.get(spaceId)
  }

  async entries(spaceId: string): Promise<readonly TimerEntry[]> {
    const section = await (await this.#deps.settings()).queries.get({ id: SECTION, spaceId })
    return entriesOf(section.value)
  }

  /** 最早那条到点之后一拍再问一次(下次到点往后挪了)。 */
  #armDue(views: readonly TimerView[]): void {
    const next = views.reduce<number | null>((min, view) => (view.nextAt !== null && (min === null || view.nextAt < min) ? view.nextAt : min), null)
    if (next === null) return
    const wait = Math.max(0, next - this.#deps.now()) + AFTER_DUE_MS
    if (wait > 2 ** 31 - 1) return
    clearTimeout(this.#due)
    this.#due = setTimeout(() => {
      this.#due = undefined
      this.#views.invalidate()
    }, wait)
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('settings.changed', (payload) => {
        const changed = payload as { id?: unknown; spaceId?: unknown } | null
        if (changed?.id !== SECTION) return
        if (typeof changed.spaceId === 'string') this.#views.invalidate(changed.spaceId)
        else this.#views.invalidate()
      }),
      stream.onJob((_jobId, record) => {
        if ((record as { type?: unknown } | null)?.type === 'job/created') this.#views.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (!first) this.#views.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    clearTimeout(this.#due)
    this.#due = undefined
    this.#views.reset()
    this.save.reset()
  }
}
