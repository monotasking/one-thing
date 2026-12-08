import type { ACPAgentState } from '@shared/ipc/acp'
import type { ModelSelection, ProviderGroup } from '../data/models-source'
import { sourceOf } from '../data/acp-agents-source'
import { isAgentProviderId, LOCAL_MODE_KINDS } from '../providers/families'


export type AgentRowStatus = 'missing' | 'ready' | 'running'

export interface AgentPickRow {
  providerId: string
  model: string
  label: string
  glyphKey: string
  custom: boolean
  agent?: ACPAgentState
  status?: AgentRowStatus
}

export interface PickerSections {
  modelGroups: ProviderGroup[]
  agentRows: AgentPickRow[]
}

function agentStatusOf(agent: ACPAgentState): AgentRowStatus | undefined {
  if (agent.status === 'connected') return 'running'
  if (agent.detect === undefined) return undefined
  return agent.detect.installed ? 'ready' : 'missing'
}

function nameOf(agent: ACPAgentState): string {
  return agent.config.name || agent.manifest?.name || agent.config.id
}

function answersTo(agent: ACPAgentState, id: string): boolean {
  return agent.config.id === id || (agent.manifest?.aliases ?? []).includes(id)
}

export function splitPickerSections(input: {
  groups: readonly ProviderGroup[]
  acpProviderId: string | undefined
  agents: readonly ACPAgentState[] | undefined
  current: ModelSelection | null
  query: string
}): PickerSections {
  const { groups, acpProviderId, agents, current, query } = input
  const kw = query.trim().toLowerCase()
  const modelGroups: ProviderGroup[] = []
  const agentRows: AgentPickRow[] = []

  for (const g of groups) {
    if (g.id === acpProviderId) continue
    const agentFamily = isAgentProviderId(g.id)
    const models = agentFamily ? [] : g.models.filter((m) => m.kind !== 'agent')
    for (const m of g.models) {
      if (!agentFamily && m.kind !== 'agent') continue
      agentRows.push({
        providerId: g.id,
        model: m.model,
        label: m.model === g.id ? g.provider : m.model,
        glyphKey: g.id,
        custom: false,
      })
    }
    if (models.length > 0) modelGroups.push({ ...g, models })
  }

  if (acpProviderId && agents) {
    for (const agent of agents) {
      const isCurrent =
        current !== null && current.provider === acpProviderId && answersTo(agent, current.model)
      if (!agent.config.enabled && !isCurrent) continue
      const label = nameOf(agent)
      if (kw && !label.toLowerCase().includes(kw) && !agent.config.id.includes(kw)) continue
      agentRows.push({
        providerId: acpProviderId,
        model: isCurrent ? current!.model : agent.config.id,
        label,
        glyphKey: agent.manifest?.icon ?? agent.config.id,
        custom: sourceOf(agent) === 'user',
        agent,
        status: agentStatusOf(agent),
      })
    }
  }

  return { modelGroups, agentRows }
}

export function agentDisplayNameOf(agents: readonly ACPAgentState[] | undefined, id: string): string {
  const agent = agents?.find((entry) => answersTo(entry, id))
  return agent ? nameOf(agent) : id
}

export function acpProviderIdOf(providers: readonly { id: string }[]): string | undefined {
  return providers.find((p) => LOCAL_MODE_KINDS[p.id] === 'acp')?.id
}
