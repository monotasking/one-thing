import { agentKindSchema, type AgentKind } from '@onething/contract/agent'
import type { SessionKind } from '@onething/contract/session-records'
import type { BuiltinAgent } from './agent-builtin-definitions.js'
import type { AgentDefinition } from './agent-definition.js'
import type { AgentActive } from './agent-settings.js'

export interface AgentChoice {
  readonly kind: AgentKind
  readonly active: AgentActive
  readonly files: ReadonlyMap<string, AgentDefinition>
  readonly builtins: Readonly<Record<AgentKind, BuiltinAgent>>
}

export type AgentFallbackReason = 'missing' | 'invalid' | 'kind-mismatch'

export interface AgentPick {
  readonly definition: AgentDefinition
  readonly tools: readonly string[]
  readonly fallback: { readonly name: string; readonly reason: AgentFallbackReason } | null
}

export function agentKindOf(kind: SessionKind): AgentKind | null {
  const parsed = agentKindSchema.safeParse(kind)
  return parsed.success ? parsed.data : null
}

export function selectAgent(choice: AgentChoice): AgentPick {
  const builtin = choice.builtins[choice.kind]
  const name = choice.active[choice.kind]
  if (name === null) return { definition: builtin, tools: builtin.tools, fallback: null }
  const picked = choice.files.get(name)
  if (picked === undefined) return { definition: builtin, tools: builtin.tools, fallback: { name, reason: 'missing' } }
  const reason = unusableReason(picked, choice.kind)
  if (reason !== null) return { definition: builtin, tools: builtin.tools, fallback: { name, reason } }
  return { definition: picked, tools: picked.tools ?? builtin.tools, fallback: null }
}

function unusableReason(definition: AgentDefinition, kind: AgentKind): AgentFallbackReason | null {
  if (definition.problems.length > 0) return 'invalid'
  if (!definition.kinds.includes(kind)) return 'kind-mismatch'
  return null
}
