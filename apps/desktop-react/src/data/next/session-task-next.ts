import type { ContractClient } from '@onething/client-next/client-next-client'
import { taskContract, type TaskContract, type TaskDescription } from '@onething/contract/task'
import { createQueryFamily, type QueryFamily } from '../kernel'
import { nextApi } from './next-connection'
import type { NextStream } from './next-stream'

export type NextStreamFeed = Pick<NextStream, 'onRecord' | 'onSignal' | 'onReady'>

export function changedTaskIdOf(payload: unknown): string {
  const id = (payload as { id?: unknown } | null)?.id
  return typeof id === 'string' ? id : ''
}

export class NextSessionTasks {
  readonly query: QueryFamily<TaskDescription>
  #offs: Array<() => void> = []

  constructor(api: () => Promise<ContractClient<TaskContract>> = () => nextApi(taskContract)) {
    this.query = createQueryFamily<TaskDescription>('next.session-task', async (ctx) =>
      (await api()).queries.describe({ id: ctx.key }),
    )
  }

  listen(stream: NextStreamFeed): void {
    if (this.#offs.length > 0) return
    this.#offs = [
      stream.onSignal('task.changed', (payload) => {
        const id = changedTaskIdOf(payload)
        if (id) this.query.invalidate(id)
      }),
      stream.onRecord((sessionId, record) => {
        if (record.type === 'session/model-changed') this.query.invalidate(sessionId)
        if (record.type === 'session/yolo-changed') this.invalidateWithThreads(sessionId)
      }),
      stream.onReady(({ first }) => {
        if (!first) this.query.invalidate()
      }),
    ]
  }

  threadsOf(projectId: string): string[] {
    return this.query.keys().filter((key) => this.query.get(key).get().data?.row.parentId === projectId)
  }

  invalidateWithThreads(sessionId: string): void {
    this.query.invalidate(sessionId)
    for (const thread of this.threadsOf(sessionId)) this.query.invalidate(thread)
  }

  reset(): void {
    for (const off of this.#offs) off()
    this.#offs = []
    this.query.reset()
  }
}

const holder: { tasks?: NextSessionTasks } = {}

export function nextSessionTasks(): NextSessionTasks {
  holder.tasks ??= new NextSessionTasks()
  return holder.tasks
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    holder.tasks?.reset()
    holder.tasks = undefined
  })
}
