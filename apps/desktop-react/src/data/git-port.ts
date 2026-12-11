import { resourcesRouter } from '@shared/ipc/resources'
import type { ResourceReadView } from '@shared/ipc/resources'


export interface GitPort {
  ready(): Promise<unknown>
  read(
    ref: string,
    name: string,
    query?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<ResourceReadView>
}

export const GIT_SCHEME_PREFIX = 'git:'

export function gitRef(workdir: string): string {
  return `${GIT_SCHEME_PREFIX}${workdir}`
}

let port: GitPort | undefined

export function configureGitPort(next: GitPort | undefined): void {
  port = next
  if (next === undefined) pending = undefined
}

async function realPort(): Promise<GitPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const resources = client.api(resourcesRouter)
  return {
    ready: () => whenConnected(),
    read: (ref, name, query, sessionId) =>
      resources.read({
        ref,
        name,
        ...(query ? { query } : {}),
        ...(sessionId ? { sessionId } : {}),
      }),
  }
}

let pending: Promise<GitPort> | undefined

export function gitPort(): Promise<GitPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
