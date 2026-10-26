import type { ContractClient } from '@onething/client-next/client-next-client'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import { translateReviewContract, type TranslateReviewContract } from '@onething/contract/translate-review'
import { createMutation, createQuery, createQueryFamily, type Mutation, type Query, type QueryFamily } from '../kernel'
import type { TranslateReviewBackend, TranslateReviewResult } from '../translate-review-backend'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **翻译审校的新后端那一套**(10-26;接缝 `../translate-review-backend.ts`)。起一次 = `translateReview.start`;结果 =
 * `translateReview.get`,那个任务的账本又记了一条(全局流的 `job` 帧)就后台对账;缺省译成什么读设置 `translate-review` 那一节。
 */

export type NextTranslateReviewFeed = Pick<NextStream, 'onJob' | 'onReady' | 'onSignal'>

export interface NextTranslateReviewDeps {
  readonly translateReview: () => Promise<ContractClient<TranslateReviewContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextTranslateReviewFeed
}

const DEFAULT_DEPS: NextTranslateReviewDeps = {
  translateReview: () => nextApi(translateReviewContract),
  settings: () => nextApi(settingsContract),
  stream: nextStream,
}

const SECTION = 'translate-review'

export class NextTranslateReviewBackend implements TranslateReviewBackend {
  readonly #deps: NextTranslateReviewDeps
  readonly #target: Query<string>
  readonly #results: QueryFamily<TranslateReviewResult>
  readonly start: Mutation<{ readonly text: string; readonly target: string; readonly spaceId: string }, string>
  #offs: Array<() => void> | undefined

  constructor(deps: NextTranslateReviewDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#target = createQuery<string>('translateReview.next.target', async () => {
      this.#listen()
      const section = await (await deps.settings()).queries.get({ id: SECTION })
      return typeof section.value.target === 'string' ? section.value.target : ''
    })
    this.#results = createQueryFamily<TranslateReviewResult>('translateReview.next.result', async (ctx) => {
      this.#listen()
      const got = await (await deps.translateReview()).queries.get({ jobId: ctx.key })
      return { translation: got.translation, final: got.final }
    })
    this.start = createMutation('translateReview.next.start', {
      run: async (input) => {
        const started = await (await deps.translateReview()).commands.start({ text: input.text, ...(input.target.trim() ? { target: input.target.trim() } : {}), spaceId: input.spaceId })
        return started.jobId
      },
    })
  }

  defaultTarget(): Query<string> {
    return this.#target
  }

  result(jobId: string): Query<TranslateReviewResult> {
    return this.#results.get(jobId)
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onJob((jobId) => this.#results.invalidate(jobId)),
      stream.onSignal('settings.changed', (payload) => {
        if ((payload as { id?: unknown } | null)?.id === SECTION) this.#target.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (first) return
        this.#results.invalidate()
        this.#target.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.#target.reset()
    this.#results.reset()
    this.start.reset()
  }
}
