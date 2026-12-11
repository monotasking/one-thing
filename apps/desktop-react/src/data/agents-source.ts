import { create } from 'zustand'
import { DEFAULT_AGENT_ID, isActiveAgent, isColleague } from '@shared/ipc/agents'
import type { AgentDefinition } from '@shared/ipc/agents'
import { createMutation, createQuery, useQuery } from './kernel'
import type { Mutation } from './kernel'
import { agentsPort } from './agents-port'
import { useSessionsSource } from './sessions-source'
import { notify } from '../services/notify'
import { t } from '../i18n'


export interface AgentOption {
  id: string
  name: string
  description: string | null
  avatar: string | null
  color: string | null
  colleague: boolean
  active: boolean
}

export interface AgentsSourceState {
  pendingAgentId: string | null
  optimistic: Record<string, string>

  start: () => Promise<void>
  refresh: () => Promise<void>
  switchAgent: (sessionId: string | null, agentId: string) => Promise<void>
  applyPendingAgent: (sessionId: string) => Promise<void>
  reset: () => void
}

export function toAgentOption(agent: AgentDefinition): AgentOption {
  const clean = (value: string | undefined): string | null => {
    const text = (value ?? '').trim()
    return text ? text : null
  }
  return {
    id: agent.id,
    name: (agent.name ?? '').trim(),
    description: clean(agent.description),
    avatar: clean(agent.avatar),
    color: clean(agent.color),
    colleague: isColleague(agent),
    active: isActiveAgent(agent),
  }
}

export function rosterOf(agents: readonly AgentOption[]): AgentOption[] {
  return agents.filter((a) => a.colleague && a.active && a.name)
}

export function findAgentOption(
  agents: readonly AgentOption[],
  agentId: string | null,
): AgentOption | undefined {
  if (!agentId) return undefined
  return agents.find((a) => a.id === agentId)
}

export function resolveAgentId(
  optimistic: Record<string, string>,
  sessionId: string | null,
  sessionAgentId: string | null,
): string {
  if (sessionId && optimistic[sessionId]) return optimistic[sessionId]
  return sessionAgentId ?? DEFAULT_AGENT_ID
}


export const agentsQuery = createQuery<readonly AgentOption[]>('agents.roster', async () => {
  const port = await agentsPort()
  const once = async (): Promise<readonly AgentOption[]> => {
    const response = await port.list()
    if (!response.success) throw new Error(response.error || 'agents.list 未成功')
    return (response.agents ?? []).map(toAgentOption)
  }
  try {
    return await once()
  } catch {
    return await once()
  }
})

const NO_AGENTS: readonly AgentOption[] = []


export function switchKey(sessionId: string): string {
  return `switch:${sessionId}`
}

export type AgentWrite =
  | { kind: 'switch'; sessionId: string; agentId: string }
  | { kind: 'apply'; sessionId: string; agentId: string }

let reconcile: Promise<void> | undefined

function dropOptimistic(sessionId: string): void {
  useAgentsSource.setState((prev) => {
    if (!(sessionId in prev.optimistic)) return prev
    const next = { ...prev.optimistic }
    delete next[sessionId]
    return { optimistic: next }
  })
}

export const agentMutation: Mutation<AgentWrite, void> = createMutation<AgentWrite, void>(
  'agents.switch',
  {
    key: (input) => switchKey(input.sessionId),

    optimistic: (input) => {
      if (input.kind !== 'switch') return
      const before = useAgentsSource.getState().optimistic
      useAgentsSource.setState({ optimistic: { ...before, [input.sessionId]: input.agentId } })
      return () => {
        useAgentsSource.setState((prev) => {
          const next = { ...prev.optimistic }
          if (input.sessionId in before) next[input.sessionId] = before[input.sessionId]
          else delete next[input.sessionId]
          return { optimistic: next }
        })
      }
    },

    run: async (input) => {
      const port = await agentsPort()
      const response = await port.updateSessionAgent(input.sessionId, input.agentId)
      if (!response.success) throw new Error(response.error || t('agent.switchFailed'))
    },

    settle: (_result, input) => {
      if (input.kind !== 'switch') return
      reconcile = (async () => {
        await useSessionsSource.getState().refresh()
        dropOptimistic(input.sessionId)
      })()
    },

    onError: (error) => {
      notify({
        level: 'warn',
        source: 'agent.switch',
        title: t('agent.switchFailed'),
        body: error.message,
        detail: error.message,
      })
    },
  },
)


let started = false

export const useAgentsSource = create<AgentsSourceState>()((set, get) => ({
  pendingAgentId: null,
  optimistic: {},

  start: async () => {
    if (started) return
    started = true
    const port = await agentsPort()
    await port.ready()
    await agentsQuery.ensure()
  },

  refresh: async () => {
    await agentsQuery.refetch()
  },

  switchAgent: async (sessionId, agentId) => {
    if (!agentId) return
    if (!sessionId) {
      set({ pendingAgentId: agentId })
      return
    }
    if (agentMutation.isPending(switchKey(sessionId))) return
    await agentMutation.run({ kind: 'switch', sessionId, agentId })
    await reconcile
  },

  applyPendingAgent: async (sessionId) => {
    const agentId = get().pendingAgentId
    if (!sessionId || !agentId) return
    set({ pendingAgentId: null })
    await agentMutation.run({ kind: 'apply', sessionId, agentId })
  },

  reset: () => {
    started = false
    reconcile = undefined
    agentsQuery.reset()
    agentMutation.reset()
    set({ pendingAgentId: null, optimistic: {} })
  },
}))

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useAgentsSource.getState().reset()
  })
}


export function useAgentRoster(): { agents: readonly AgentOption[]; inflight: boolean } {
  const snapshot = useQuery(agentsQuery)
  return { agents: snapshot.data ?? NO_AGENTS, inflight: snapshot.inflight }
}
