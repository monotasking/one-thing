import { createMutation } from '../data/kernel'
import { projectThreads } from '../data/project-threads'
import { t as translate } from '../i18n'
import { notify } from '../services/notify'
import { sidebarErrorText } from './sidebar-errors'

export const setThreadStatus = createMutation<{ threadId: string; state: 'completed' | 'reopened' }, void>('threads.setStatus', {
  run: async ({ threadId, state }) => {
    const outcome = await projectThreads()?.setStatus(threadId, state)
    if (!outcome) throw new Error(translate('projectView.unavailable'))
    if (!outcome.ok) throw Object.assign(new Error(outcome.message), { code: outcome.code })
  },
  key: ({ threadId }) => threadId,
  onError: (error) => {
    const code = (error as Error & { code?: string | null }).code ?? null
    notify({
      level: 'error',
      source: 'threads.setStatus',
      title: translate('projectView.setStatusFailed'),
      body: sidebarErrorText({ code, message: error.message }, translate),
      detail: error.message,
    })
  },
})

if (import.meta.hot) import.meta.hot.dispose(() => setThreadStatus.reset())
