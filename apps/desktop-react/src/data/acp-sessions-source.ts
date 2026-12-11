import {
  acpRouter,
  type ACPAdoptSessionResponse,
  type ACPAgentState,
  type ACPForkSessionResponse,
  type ACPListRemoteSessionsResponse,
  type ACPReconnectAgentResponse,
  type AcpReconnectBackoff,
  type AcpRemoteSessionInfo,
} from '@shared/ipc/acp'
import { createMutation, createQueryFamily, type Mutation } from './kernel'
import { acpAgentsQuery, replaceAgentRow } from './acp-agents-source'


export type AcpRemoteSession = AcpRemoteSessionInfo
export type AcpListRemoteSessionsResponse = ACPListRemoteSessionsResponse
export type AcpAdoptSessionResponse = ACPAdoptSessionResponse
export type AcpForkSessionResponse = ACPForkSessionResponse
export type AcpReconnectAgentResponse = ACPReconnectAgentResponse
export type AcpAgentBackoff = AcpReconnectBackoff
export type AcpLifeFailCode = 'unsupported' | 'unavailable' | 'failed'


export interface AcpSessionsPort {
  ready(): Promise<unknown>
  listRemoteSessions(agentId: string, cwd: string | undefined): Promise<AcpListRemoteSessionsResponse>
  adoptSession(input: { agentId: string; acpSessionId: string; cwd: string }): Promise<AcpAdoptSessionResponse>
  forkSession(input: { sessionId: string; agentId?: string }): Promise<AcpForkSessionResponse>
  reconnectAgent(agentId: string): Promise<AcpReconnectAgentResponse>
}

let port: AcpSessionsPort | undefined
let pending: Promise<AcpSessionsPort> | undefined

export function configureAcpSessionsPort(next: AcpSessionsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<AcpSessionsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const acp = client.api(acpRouter)
  return {
    ready: () => whenConnected(),
    listRemoteSessions: (agentId, cwd) => acp.listRemoteSessions(cwd ? { agentId, cwd } : { agentId }),
    adoptSession: (input) => acp.adoptSession(input),
    forkSession: (input) => acp.forkSession(input),
    reconnectAgent: (agentId) => acp.reconnectAgent({ agentId }),
  }
}

function acpSessionsPort(): Promise<AcpSessionsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}


export function sessionCapabilityOf(state: ACPAgentState, cap: 'list' | 'fork'): boolean | undefined {
  const caps = state.capabilities
  if (!caps) return undefined
  const session = (caps as Record<string, unknown>).sessionCapabilities
  if (!session || typeof session !== 'object') return false
  const value = (session as Record<string, unknown>)[cap]
  return value !== undefined && value !== null && value !== false
}

export function importCandidatesOf(rows: readonly ACPAgentState[] | undefined): ACPAgentState[] {
  return (rows ?? []).filter(
    (row) => row.config.enabled && Boolean(row.detect?.installed) && sessionCapabilityOf(row, 'list') !== false,
  )
}

export function forkAgentOf(
  session: { provider?: string | null; model?: string | null } | undefined,
  rows: readonly ACPAgentState[] | undefined,
): string | undefined {
  if (!session || session.provider !== 'acp' || !session.model) return undefined
  const row = rows?.find((r) => r.config.id === session.model)
  if (!row) return undefined
  return sessionCapabilityOf(row, 'fork') === true ? row.config.id : undefined
}

export function backoffOf(state: ACPAgentState): AcpAgentBackoff | undefined {
  return state.backoff
}

export function backoffLatched(state: ACPAgentState): boolean {
  return backoffOf(state)?.latched === true
}

export function remoteUpdatedAtMs(value: string | number | undefined): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string' || !value) return undefined
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? undefined : ms
}

export function remoteSessionsKey(agentId: string, cwd: string): string {
  return `${agentId}\u0000${cwd}`
}

function parseRemoteKey(key: string): { agentId: string; cwd: string } {
  const at = key.indexOf('\u0000')
  return at === -1 ? { agentId: key, cwd: '' } : { agentId: key.slice(0, at), cwd: key.slice(at + 1) }
}


export const remoteSessionsFamily = createQueryFamily<AcpListRemoteSessionsResponse>(
  'acp.remoteSessions',
  async (context) => {
    const { agentId, cwd } = parseRemoteKey(context.key)
    const p = await acpSessionsPort()
    await p.ready()
    return p.listRemoteSessions(agentId, cwd || undefined)
  },
)


export interface AdoptInput {
  agentId: string
  acpSessionId: string
  cwd: string
}

export function adoptPendingKey(agentId: string, acpSessionId: string): string {
  return `${agentId}\u0000${acpSessionId}`
}

export const adoptSessionMutation: Mutation<AdoptInput, AcpAdoptSessionResponse> = createMutation<
  AdoptInput,
  AcpAdoptSessionResponse
>('acp.adoptSession', {
  key: (input) => adoptPendingKey(input.agentId, input.acpSessionId),
  run: async (input) => (await acpSessionsPort()).adoptSession(input),
  settle: (_result, input) => remoteSessionsFamily.invalidate(remoteSessionsKey(input.agentId, input.cwd)),
})

export const forkSessionMutation: Mutation<{ sessionId: string; agentId?: string }, AcpForkSessionResponse> =
  createMutation<{ sessionId: string; agentId?: string }, AcpForkSessionResponse>('acp.forkSession', {
    key: (input) => input.sessionId,
    run: async (input) => (await acpSessionsPort()).forkSession(input),
  })

export const reconnectAgentMutation: Mutation<string, AcpReconnectAgentResponse> = createMutation<
  string,
  AcpReconnectAgentResponse
>('acp.reconnectAgent', {
  key: (agentId) => agentId,
  run: async (agentId) => (await acpSessionsPort()).reconnectAgent(agentId),
  settle: (result) => {
    if (result.ok && result.state?.config) {
      const next = result.state
      acpAgentsQuery.patch((prev) => (prev ? replaceAgentRow(prev, next) : prev))
    }
    acpAgentsQuery.invalidate()
  },
})

export function resetAcpSessionsSource(): void {
  pending = undefined
  remoteSessionsFamily.reset()
  adoptSessionMutation.reset()
  forkSessionMutation.reset()
  reconnectAgentMutation.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetAcpSessionsSource()
  })
}
