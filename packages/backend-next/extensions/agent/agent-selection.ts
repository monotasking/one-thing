import type { AgentKind } from '@onething/contract/agent'
import type { TaskIdentity } from '@onething/contract/stages'
import type { BuiltinAgent } from './agent-builtin-definitions.js'
import type { AgentDefinition } from './agent-definition.js'
import type { AgentActive } from './agent-settings.js'

export interface AgentChoice {
  readonly kind: AgentKind
  readonly own: string | null
  readonly active: AgentActive
  readonly files: ReadonlyMap<string, AgentDefinition>
  readonly builtins: Readonly<Record<AgentKind, BuiltinAgent>>
}

export type UnusableReason = 'invalid' | 'kind-mismatch'

export type AgentFallbackReason = 'missing' | UnusableReason

export interface AgentRefusal {
  readonly name: string
  readonly reason: AgentFallbackReason
}

export interface AgentPick {
  readonly definition: AgentDefinition
  readonly tools: readonly string[]
  readonly from: 'own' | 'space' | 'builtin'
  readonly refusedOwn: AgentRefusal | null
  readonly fallback: AgentRefusal | null
}

export function agentKindOf(session: Pick<TaskIdentity, 'kind' | 'parentId' | 'channel'>): AgentKind {
  if (session.channel !== null) return 'channel'
  if (session.kind === 'project') return 'project'
  if (session.kind === 'coding' && session.parentId !== null) return 'thread'
  return session.kind
}

export function selectAgent(choice: AgentChoice): AgentPick {
  const builtin = choice.builtins[choice.kind]
  const own = choice.own === null ? null : named(choice, choice.own)
  if (own !== null && 'definition' in own) return { ...picked(own.definition, builtin), from: 'own', refusedOwn: null, fallback: null }
  const name = choice.active[choice.kind]
  const active = name === null ? null : named(choice, name)
  if (active !== null && 'definition' in active) return { ...picked(active.definition, builtin), from: 'space', refusedOwn: own, fallback: null }
  return { ...picked(builtin, builtin), from: 'builtin', refusedOwn: own, fallback: active }
}

function named(choice: AgentChoice, name: string): { readonly definition: AgentDefinition } | AgentRefusal {
  const builtin = choice.builtins[choice.kind]
  if (name === builtin.name) return { definition: builtin }
  const definition = choice.files.get(name)
  if (definition === undefined) return { name, reason: 'missing' }
  const reason = unusableReason(definition, choice.kind)
  return reason === null ? { definition } : { name, reason }
}

function picked(definition: AgentDefinition, builtin: BuiltinAgent): Pick<AgentPick, 'definition' | 'tools'> {
  return { definition, tools: definition.tools ?? builtin.tools }
}

export function unusableReason(definition: AgentDefinition, kind: AgentKind): UnusableReason | null {
  if (definition.problems.length > 0) return 'invalid'
  if (!definition.kinds.includes(kind)) return 'kind-mismatch'
  return null
}
