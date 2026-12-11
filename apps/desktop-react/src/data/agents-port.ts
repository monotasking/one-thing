import type { AgentsListResponse } from '@shared/ipc/agents'
import { sessionsRouter, type SessionMutationResponse } from '@shared/ipc/sessions'
import { agentsRouter } from '@shared/ipc/agents'

export interface AgentsPort {
  ready(): Promise<unknown>
  list(): Promise<AgentsListResponse>
  updateSessionAgent(sessionId: string, agentId: string): Promise<SessionMutationResponse>
}

let port: AgentsPort | undefined

export function configureAgentsPort(next: AgentsPort | undefined): void {
  port = next
}

async function realPort(): Promise<AgentsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const agentsApi = client.api(agentsRouter)
  const sessionsApi = client.api(sessionsRouter)
  return {
    ready: () => whenConnected(),
    list: () => agentsApi.list({}),
    updateSessionAgent: (sessionId, agentId) => sessionsApi.updateAgent({ sessionId, agentId }),
  }
}

let pending: Promise<AgentsPort> | undefined

export function agentsPort(): Promise<AgentsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
