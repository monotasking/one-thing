import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { timerContract, type TimerCard, type TimerContract } from '@onething/contract/timer'
import { t, type MessageKey } from '../../i18n'
import { notify } from '../../services/notify'
import { createKeyOf, proposalKey, type AutomationChange, type AutomationDraft, type AutomationProposalRef, type AutomationsBackend, type AutomationView } from '../automations-backend'
import { createMutation, createQueryFamily, type Mutation, type Query, type QueryFamily } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

export interface NextAutomationsDeps {
  readonly timer: () => Promise<ContractClient<TimerContract>>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
  readonly now: () => number
}

const DEFAULT_DEPS: NextAutomationsDeps = { timer: () => nextApi(timerContract), stream: nextStream, now: () => Date.now() }

const SECTION = 'timer'
const AFTER_DUE_MS = 1500
const LONGEST_TIMEOUT_MS = 2 ** 31 - 1

const ERROR_TEXT: Readonly<Record<string, MessageKey>> = {
  TEXT_EMPTY: 'automation.error.textEmpty',
  CRON_INVALID: 'automation.error.whenInvalid',
  AUTOMATION_NOT_FOUND: 'automation.error.gone',
  SESSION_NOT_FOUND: 'sessionSidebar.error.sessionNotFound',
  THREAD_NOT_ALLOWED: 'automation.error.thread',
  SPACE_NOT_FOUND: 'sessionSidebar.error.spaceNotFound',
  WORKDIR_NOT_FOUND: 'sessionSidebar.error.dirNotFound',
}

function failed(title: MessageKey) {
  return (error: Error) => {
    const known = error instanceof ContractError ? ERROR_TEXT[error.code] : undefined
    notify({ level: 'error', source: 'automation', title: t(title), body: known ? t(known) : error.message, detail: error.message })
  }
}

export function automationOf(card: TimerCard): AutomationView | null {
  if (!card.message) return null
  return {
    sessionId: card.message.sessionId,
    text: card.message.text,
    cron: card.cron,
    timezone: card.timezone,
    nextAt: card.nextAt,
    missedAt: card.missedAt,
    paused: card.paused,
    problem: card.problems[0] ?? null,
    proposal: card.proposal,
  }
}

function created(card: TimerCard): AutomationView {
  const view = automationOf(card)
  if (!view) throw new Error(`timer ${card.id} has no message`)
  return view
}

const withView = (list: readonly AutomationView[] | undefined, view: AutomationView): readonly AutomationView[] => {
  const rest = list ?? []
  return rest.some((one) => one.sessionId === view.sessionId) ? rest.map((one) => (one.sessionId === view.sessionId ? view : one)) : [...rest, view]
}

export class NextAutomations implements AutomationsBackend {
  readonly #deps: NextAutomationsDeps
  readonly #views: QueryFamily<readonly AutomationView[]>
  readonly #spaces = new Set<string>()
  readonly create: Mutation<AutomationDraft, AutomationView>
  readonly update: Mutation<AutomationChange, AutomationView>
  readonly remove: Mutation<{ readonly sessionId: string }, void>
  readonly runNow: Mutation<{ readonly sessionId: string }, void>
  readonly dismiss: Mutation<AutomationProposalRef, void>
  #offs: Array<() => void> | undefined
  #due: ReturnType<typeof setTimeout> | undefined

  constructor(deps: NextAutomationsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#views = createQueryFamily<readonly AutomationView[]>('automations.next.list', async (ctx) => {
      this.#listen()
      const listed = await (await deps.timer()).queries.list({ spaceId: ctx.key })
      const views = listed.timers.flatMap((card) => automationOf(card) ?? [])
      this.#armDue(views)
      return views
    })
    this.create = createMutation('automations.next.create', {
      key: (draft) => createKeyOf(draft),
      run: async (draft) => {
        const view = created(await (await deps.timer()).commands.create(draft))
        this.#spaces.add(draft.spaceId)
        this.#views.get(draft.spaceId).patch((list) => withView(list, view))
        return view
      },
      onError: failed('automation.failed.create'),
      settle: (_view, draft) => this.#views.invalidate(draft.spaceId),
    })
    this.update = createMutation('automations.next.update', {
      key: (change) => change.sessionId,
      run: async (change) => {
        const view = created(await (await deps.timer()).commands.update(change))
        this.#patchAll((list) => (list?.some((one) => one.sessionId === view.sessionId) ? withView(list, view) : list))
        return view
      },
      onError: failed('automation.failed.update'),
      settle: () => this.#views.invalidate(),
    })
    this.remove = createMutation('automations.next.remove', {
      key: (input) => input.sessionId,
      run: async (input) => {
        await (await deps.timer()).commands.remove(input)
        this.#patchAll((list) => list?.filter((one) => one.sessionId !== input.sessionId))
      },
      onError: failed('automation.failed.remove'),
      settle: () => this.#views.invalidate(),
    })
    this.runNow = createMutation('automations.next.runNow', {
      key: (input) => input.sessionId,
      run: async (input) => {
        await (await deps.timer()).commands.runNow(input)
      },
      onError: failed('automation.failed.runNow'),
    })
    this.dismiss = createMutation('automations.next.dismiss', {
      key: proposalKey,
      run: async (input) => {
        await (await deps.timer()).commands.dismissProposal(input)
      },
      onError: failed('automation.failed.dismiss'),
    })
  }

  list(spaceId: string): Query<readonly AutomationView[]> {
    this.#spaces.add(spaceId)
    return this.#views.get(spaceId)
  }

  #patchAll(change: (list: readonly AutomationView[] | undefined) => readonly AutomationView[] | undefined): void {
    for (const spaceId of this.#spaces) this.#views.get(spaceId).patch(change)
  }

  #armDue(views: readonly AutomationView[]): void {
    const next = Math.min(...views.map((view) => view.nextAt ?? Number.POSITIVE_INFINITY))
    const wait = Math.max(0, next - this.#deps.now()) + AFTER_DUE_MS
    if (wait > LONGEST_TIMEOUT_MS) return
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
    for (const mutation of [this.create, this.update, this.remove, this.runNow, this.dismiss]) mutation.reset()
  }
}
