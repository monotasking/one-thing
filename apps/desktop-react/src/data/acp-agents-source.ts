import {
  acpRouter,
  type ACPAddAgentResponse,
  type ACPAgentConfig,
  type ACPAgentState,
  type ACPAuthenticateRequest,
  type ACPAuthenticateResponse,
  type ACPDetectResponse,
  type ACPGetAgentsResponse,
  type ACPRemoveAgentResponse,
  type ACPUpdateAgentResponse,
} from '@shared/ipc/acp'
import { createMutation, createQuery, type Mutation } from './kernel'
import { notify } from '../services/notify'
import { t } from '../i18n'


export interface AcpAgentsPort {
  ready(): Promise<unknown>
  getAgents(): Promise<ACPGetAgentsResponse>
  detect(agentId?: string): Promise<ACPDetectResponse>
  refreshRegistry(): Promise<ACPDetectResponse>
  addAgent(config: ACPAgentConfig): Promise<ACPAddAgentResponse>
  updateAgent(config: ACPAgentConfig): Promise<ACPUpdateAgentResponse>
  removeAgent(agentId: string): Promise<ACPRemoveAgentResponse>
  authenticate(request: ACPAuthenticateRequest): Promise<ACPAuthenticateResponse>
  onAgentState(callback: (state: ACPAgentState) => void): () => void
}

let port: AcpAgentsPort | undefined
let pending: Promise<AcpAgentsPort> | undefined

export function configureAcpAgentsPort(next: AcpAgentsPort | undefined): void {
  port = next
  pending = undefined
}

export function agentStateOfFrame(data: unknown): ACPAgentState | null {
  if (!data || typeof data !== 'object') return null
  const state = (data as { state?: unknown }).state
  if (!state || typeof state !== 'object') return null
  const config = (state as { config?: unknown }).config
  if (!config || typeof config !== 'object' || typeof (config as { id?: unknown }).id !== 'string') return null
  return state as ACPAgentState
}

async function realPort(): Promise<AcpAgentsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const acp = client.api(acpRouter)
  return {
    ready: () => whenConnected(),
    getAgents: () => acp.getAgents({}),
    detect: (agentId) => acp.detect(agentId ? { agentId } : {}),
    refreshRegistry: () => acp.refreshRegistry({}),
    addAgent: (config) => acp.addAgent({ config }),
    updateAgent: (config) => acp.updateAgent({ config }),
    removeAgent: (agentId) => acp.removeAgent({ agentId }),
    authenticate: (request) => acp.authenticate(request),
    onAgentState: (callback) =>
      client.events.onAny((frame) => {
        if (frame.name !== 'acp:agent-state') return
        const state = agentStateOfFrame(frame.data)
        if (state) callback(state)
      }),
  }
}

function acpAgentsPort(): Promise<AcpAgentsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}

function rowsOf(response: ACPGetAgentsResponse): ACPAgentState[] {
  if (!response.success) throw new Error(response.error || t('agents.loadFailed'))
  return response.agents ?? []
}

export const acpAgentsQuery = createQuery<ACPAgentState[]>('acp.agents', async () => {
  const p = await acpAgentsPort()
  await p.ready()
  return rowsOf(await p.getAgents())
})


export function replaceAgentRow(rows: readonly ACPAgentState[], next: ACPAgentState): ACPAgentState[] {
  const index = rows.findIndex((row) => row.config.id === next.config.id)
  if (index === -1) return [...rows, next]
  const out = rows.slice()
  out[index] = {
    ...next,
    manifest: next.manifest ?? rows[index]!.manifest,
    source: next.source ?? rows[index]!.source,
    detect: next.detect ?? rows[index]!.detect,
  }
  return out
}

export function sourceOf(state: ACPAgentState): 'builtin' | 'registry' | 'user' {
  return state.source ?? 'user'
}

export function updatePayloadOf(state: ACPAgentState, patch: Partial<ACPAgentConfig>): ACPAgentConfig {
  const base: Partial<ACPAgentConfig> = { ...state.config }
  if (sourceOf(state) !== 'user' && !('enabled' in patch)) {
    const defaultEnabled = state.detect?.installed ?? false
    if (state.config.enabled === defaultEnabled) delete base.enabled
  }
  return { ...base, ...patch, id: state.config.id } as ACPAgentConfig
}

export function agentIdFromName(name: string, taken: readonly string[]): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const base = slug || `custom-${Date.now().toString(36)}`
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base}-${n}`)) n += 1
  return `${base}-${n}`
}

export function argsFromLine(line: string): string[] {
  return line.split(/\s+/).filter(Boolean)
}

export function argsToLine(args: readonly string[] | undefined): string {
  return (args ?? []).join(' ')
}


function failed(error: Error, title: string, source: string): void {
  notify({ level: 'error', source, title, body: error.message, detail: error.message })
}

function rosterWrite(name: string, call: (p: AcpAgentsPort) => Promise<ACPDetectResponse>): Mutation<void, void> {
  return createMutation<void, void>(name, {
    run: async () => {
      const rows = rowsOf(await call(await acpAgentsPort()))
      acpAgentsQuery.patch(rows)
    },
  })
}

export const detectAgentsMutation: Mutation<void, void> = rosterWrite('acp.detect', (p) => p.detect())
export const refreshRegistryMutation: Mutation<void, void> = rosterWrite('acp.refreshRegistry', (p) =>
  p.refreshRegistry(),
)

export interface UpdateAgentInput {
  state: ACPAgentState
  patch: Partial<ACPAgentConfig>
}

export function updatePendingKey(agentId: string, part: UpdatePart): string {
  return `${agentId}\u0000${part}`
}

export type UpdatePart = 'enabled' | 'unattended' | 'advanced'

function updatePartOf(patch: Partial<ACPAgentConfig>): UpdatePart {
  if ('enabled' in patch) return 'enabled'
  if ('unattended' in patch) return 'unattended'
  return 'advanced'
}

export const updateAgentMutation: Mutation<UpdateAgentInput, void> = createMutation<UpdateAgentInput, void>(
  'acp.updateAgent',
  {
    key: (input) => updatePendingKey(input.state.config.id, updatePartOf(input.patch)),
    optimistic: (input) =>
      acpAgentsQuery.patch((prev) =>
        prev
          ? prev.map((row) =>
              row.config.id === input.state.config.id
                ? { ...row, config: { ...row.config, ...input.patch } as ACPAgentConfig }
                : row,
            )
          : prev,
      ),
    run: async (input) => {
      const response = await (await acpAgentsPort()).updateAgent(updatePayloadOf(input.state, input.patch))
      if (!response.success) throw new Error(response.error || t('agents.saveFailed'))
    },
    onError: (error) => failed(error, t('agents.saveFailed'), 'settings.agents'),
    settle: () => acpAgentsQuery.invalidate(),
  },
)

export const addAgentMutation: Mutation<ACPAgentConfig, void> = createMutation<ACPAgentConfig, void>(
  'acp.addAgent',
  {
    run: async (config) => {
      const response = await (await acpAgentsPort()).addAgent(config)
      if (!response.success) throw new Error(response.error || t('agents.saveFailed'))
      if (response.agent) acpAgentsQuery.patch((prev) => replaceAgentRow(prev ?? [], response.agent!))
    },
    onError: (error) => failed(error, t('agents.saveFailed'), 'settings.agents'),
    settle: () => acpAgentsQuery.invalidate(),
  },
)

export const removeAgentMutation: Mutation<string, void> = createMutation<string, void>('acp.removeAgent', {
  key: (agentId) => agentId,
  optimistic: (agentId) => acpAgentsQuery.patch((prev) => prev?.filter((row) => row.config.id !== agentId)),
  run: async (agentId) => {
    const response = await (await acpAgentsPort()).removeAgent(agentId)
    if (!response.success) throw new Error(response.error || t('agents.saveFailed'))
  },
  onError: (error) => failed(error, t('agents.removeFailed'), 'settings.agents'),
  settle: () => acpAgentsQuery.invalidate(),
})

export const authenticateAgentMutation: Mutation<ACPAuthenticateRequest, ACPAuthenticateResponse> = createMutation<
  ACPAuthenticateRequest,
  ACPAuthenticateResponse
>('acp.authenticate', {
  key: (request) => request.agentId,
  run: async (request) => (await acpAgentsPort()).authenticate(request),
})


let unsubscribe: (() => void) | undefined
let starting: Promise<void> | undefined

export function startAcpAgentsSource(): Promise<void> {
  starting ??= (async () => {
    const p = await acpAgentsPort()
    await p.ready()
    unsubscribe?.()
    unsubscribe = p.onAgentState((state) => {
      if (acpAgentsQuery.get().data === undefined) return
      acpAgentsQuery.patch((prev) => (prev ? replaceAgentRow(prev, state) : prev))
    })
  })().catch(() => {
  })
  return starting
}

export function resetAcpAgentsSource(): void {
  unsubscribe?.()
  unsubscribe = undefined
  starting = undefined
  pending = undefined
  acpAgentsQuery.reset()
  detectAgentsMutation.reset()
  refreshRegistryMutation.reset()
  updateAgentMutation.reset()
  addAgentMutation.reset()
  removeAgentMutation.reset()
  authenticateAgentMutation.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetAcpAgentsSource()
  })
}
