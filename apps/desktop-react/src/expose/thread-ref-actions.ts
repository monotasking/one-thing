import { createMutation } from '../data/kernel'
import { projectThreads } from '../data/project-threads'
import { sessionSidebar, type SidebarThreadRow } from '../data/sessions-sidebar'
import { t as translate } from '../i18n'
import { notify } from '../services/notify'
import { sidebarErrorText } from './sidebar-errors'

export type ThreadRefAction = 'allow' | 'deny' | 'retry'

export interface ThreadRefActionInput {
  readonly projectId: string
  readonly row: SidebarThreadRow
  readonly action: ThreadRefAction
}

const SETTLE_LIMIT_MS = 2000

export const threadRefActionKey = (threadId: string, action: ThreadRefAction) => `${threadId}:${action}`

function rowChanged({ projectId, row }: ThreadRefActionInput): Promise<void> {
  const store = sessionSidebar()?.store
  if (store === undefined) return Promise.resolve()
  const changed = () => {
    const now = store.getState().threads.get(projectId)?.get(row.id)
    return now?.status !== row.status || now.wants !== row.wants
  }
  if (changed()) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      off()
      resolve()
    }
    const timer = setTimeout(finish, SETTLE_LIMIT_MS)
    const off = store.subscribe(() => {
      if (changed()) finish()
    })
  })
}

export const threadRefAction = createMutation<ThreadRefActionInput, void>('threads.refAction', {
  run: async (input) => {
    const { row, action } = input
    const threads = projectThreads()
    if (threads === undefined) throw new Error(translate('projectView.unavailable'))
    const outcome = action === 'retry'
      ? await threads.send(row.id, translate('threadRefs.retryMessage'))
      : await threads.answer(row.id, row.wants, action)
    if (!outcome.ok) throw Object.assign(new Error(outcome.message), { code: outcome.code })
    await rowChanged(input)
  },
  key: ({ row, action }) => threadRefActionKey(row.id, action),
  onError: (error, { action }) => {
    const code = (error as Error & { code?: string | null }).code ?? null
    notify({
      level: 'error',
      source: 'threads.refAction',
      title: translate(action === 'retry' ? 'threadRefs.retryFailed' : 'threadRefs.answerFailed'),
      body: sidebarErrorText({ code, message: error.message }, translate),
      detail: error.message,
    })
  },
})

if (import.meta.hot) import.meta.hot.dispose(() => threadRefAction.reset())
