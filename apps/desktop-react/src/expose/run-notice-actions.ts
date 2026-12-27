import { commandsBackend } from '../data/commands-source'
import { createMutation } from '../data/kernel'
import { modelMutation } from '../data/models-source'
import { runResumeBackend } from '../data/run-resume'
import { t } from '../i18n'
import { notify } from '../services/notify'
import { useClosedNotices } from './closed-notices'

export type ResumeHow =
  | { readonly kind: 'now' }
  | { readonly kind: 'compact' }
  | { readonly kind: 'at'; readonly at: number }
  | { readonly kind: 'model'; readonly provider: string; readonly model: string }

export interface ResumeInput {
  readonly key: string
  readonly sessionIds: readonly string[]
  readonly runIds: readonly string[]
  readonly how: ResumeHow
}

async function prepare({ sessionIds, how }: ResumeInput): Promise<void> {
  if (how.kind === 'model') {
    for (const sessionId of sessionIds) {
      await modelMutation.run({ kind: 'select', sessionId, provider: how.provider, model: how.model })
      const failure = modelMutation.get().error
      if (failure !== undefined) throw new Error(failure)
    }
  }
  if (how.kind === 'compact') {
    for (const sessionId of sessionIds) {
      const outcome = await commandsBackend().compact(sessionId)
      if (outcome.kind === 'failed') throw new Error(outcome.error)
    }
  }
}

const failed = (error: Error) => {
  notify({ level: 'error', source: 'run.resume', title: t('runNotice.resumeFailed'), body: error.message, detail: error.message })
}

export const resumeRuns = createMutation<ResumeInput, void>('runs.resume', {
  key: ({ key }) => key,
  run: async (input) => {
    const backend = runResumeBackend()
    if (backend === undefined) throw new Error(t('projectView.unavailable'))
    await prepare(input)
    if (input.how.kind === 'at') await backend.book(input.sessionIds, input.how.at)
    else await backend.now(input.sessionIds)
    if (input.how.kind !== 'at') useClosedNotices.getState().closeFaults(input.runIds)
  },
  onError: failed,
})

export const cancelBooking = createMutation<{ readonly sessionIds: readonly string[] }, void>('runs.cancelBooking', {
  run: async ({ sessionIds }) => {
    await runResumeBackend()?.cancel(sessionIds)
  },
  onError: failed,
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resumeRuns.reset()
    cancelBooking.reset()
  })
}
