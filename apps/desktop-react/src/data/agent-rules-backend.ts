import type { Mutation, Query } from './kernel'


export type AgentRuleKind = 'chat' | 'coding' | 'project' | 'thread' | 'channel'

export const AGENT_RULE_KINDS: readonly AgentRuleKind[] = ['chat', 'coding', 'project', 'thread', 'channel']

export interface AgentRuleCard {
  readonly name: string
  readonly builtin: boolean
  readonly file: string | null
  readonly kinds: readonly AgentRuleKind[]
  readonly providerId: string | null
  readonly modelId: string | null
  readonly unknown: readonly string[]
  readonly problems: readonly string[]
}

export interface AgentRulesView {
  readonly dir: string
  readonly active: Readonly<Record<AgentRuleKind, string | null>>
  readonly rules: readonly AgentRuleCard[]
}

export interface AgentRulesBackend {
  view(spaceId: string): Query<AgentRulesView>
  readonly activate: Mutation<{ readonly kind: AgentRuleKind; readonly name: string | null; readonly spaceId: string }, void>
  readonly reload: Mutation<void, void>
}

export function ruleUsableFor(rule: AgentRuleCard, kind: AgentRuleKind): boolean {
  return rule.problems.length === 0 && rule.kinds.includes(kind)
}
