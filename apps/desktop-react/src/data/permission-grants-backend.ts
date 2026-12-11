import type { Mutation, Query } from './kernel'


export interface CommandRuleGroup {
  readonly workdir: string
  readonly classes: readonly string[]
}

export interface PermissionRulesFacts {
  readonly commandRules: readonly CommandRuleGroup[]
  readonly defaultYolo: boolean
}

export interface AutoConnectorFacts {
  readonly id: string
  readonly name: string
}

export interface PermissionRulesSlot {
  readonly query: Query<PermissionRulesFacts>
  readonly removeRule: Mutation<{ readonly workdir: string; readonly cls: string }, void>
  readonly setDefaultYolo: Mutation<boolean, void>
}

export interface AutoConnectorsSlot {
  readonly query: Query<readonly AutoConnectorFacts[]>
  readonly askAgain: Mutation<string, void>
}

export interface PermissionGrantsBackend {
  readonly appGrants?: true
  readonly rules?: PermissionRulesSlot
  readonly autoConnectors?: AutoConnectorsSlot
}

export function commandRuleKey(workdir: string, cls: string): string {
  return `${workdir}\u0000${cls}`
}
