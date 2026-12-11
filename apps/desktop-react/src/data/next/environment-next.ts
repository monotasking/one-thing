import type { ContractClient } from '@onething/client-next/client-next-client'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import type { SessionEnvironment } from '@onething/contract/stages'
import { createQueryFamily, type QueryFamily } from '../kernel'
import { nextApi } from './next-connection'
import type { NextStream } from './next-stream'


export type NextStreamFeed = Pick<NextStream, 'onRecord' | 'onSignal' | 'onReady'>

function sessionIdOf(payload: unknown): string {
  const id = (payload as { sessionId?: unknown } | null)?.sessionId
  return typeof id === 'string' ? id : ''
}

export class NextEnvironments {
  readonly query: QueryFamily<SessionEnvironment>
  #offs: Array<() => void> = []

  constructor(api: () => Promise<ContractClient<SessionContract>> = () => nextApi(sessionContract)) {
    this.query = createQueryFamily<SessionEnvironment>('next.environment', async (ctx) =>
      (await api()).queries.environment({ sessionId: ctx.key }),
    )
  }

  listen(stream: NextStreamFeed): void {
    if (this.#offs.length > 0) return
    this.#offs = [
      stream.onSignal('session.environment-changed', (payload) => {
        const sessionId = sessionIdOf(payload)
        if (sessionId) this.query.invalidate(sessionId)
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
    return this.query.keys().filter((key) => this.query.get(key).get().data?.parentSessionId === projectId)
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

const holder: { environments?: NextEnvironments } = {}

export function nextEnvironments(): NextEnvironments {
  holder.environments ??= new NextEnvironments()
  return holder.environments
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    holder.environments?.reset()
    holder.environments = undefined
  })
}
