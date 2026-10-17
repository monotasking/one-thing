import type { AgentKind } from '@onething/contract/agent'
import type { SessionEnvironment } from '@onething/contract/stages'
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

export function agentKindOf(session: Pick<SessionEnvironment, 'kind' | 'parentSessionId'>): AgentKind {
  if (session.kind === 'project') return 'project'
  if (session.kind === 'coding' && session.parentSessionId !== null) return 'thread'
  return session.kind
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
