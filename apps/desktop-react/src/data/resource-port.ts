import { resourcesRouter } from '@shared/ipc/resources'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'


export interface ResourceEventFact {
  ref: string
  event: string
  payload: unknown
}

export interface ResourcePort {
  ready(): Promise<unknown>
  read(ref: string, name: string, query?: Record<string, unknown>): Promise<ResourceReadView>
  do(ref: string, op: string, params?: Record<string, unknown>): Promise<ResourceOutcomeView>
  onResourceEvent(prefix: string, callback: (event: ResourceEventFact) => void): () => void
}

export function asResourceEvent(data: unknown): ResourceEventFact | null {
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  if (typeof row.ref !== 'string' || typeof row.event !== 'string') return null
  return { ref: row.ref, event: row.event, payload: row.payload }
}

export async function createResourcePort(): Promise<ResourcePort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const resources = client.api(resourcesRouter)
  return {
    ready: () => whenConnected(),
    read: (ref, name, query) => resources.read({ ref, name, ...(query ? { query } : {}) }),
    do: (ref, op, params) => resources.do({ ref, op, ...(params ? { params } : {}) }),
    onResourceEvent: (prefix, callback) =>
      client.events.onAny((frame) => {
        if (frame.name !== 'resource:event') return
        const fact = asResourceEvent(frame.data)
        if (!fact || !fact.ref.startsWith(prefix)) return
        callback(fact)
      }),
  }
}

export class ResourcePortSlot {
  private injected: ResourcePort | undefined
  private pending: Promise<ResourcePort> | undefined

  configure(next: ResourcePort | undefined): void {
    this.injected = next
  }

  get(): Promise<ResourcePort> {
    if (this.injected) return Promise.resolve(this.injected)
    this.pending ??= createResourcePort()
    return this.pending
  }
}
