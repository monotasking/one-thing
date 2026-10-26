import type { Mutation, Query } from './kernel'

/**
 * **「对话规则」的数据层接缝**(10-26;扩展页里「对话规则」那只扩展的详情)。只有新后端有这件事(契约 `agent`:`list` / `activate` /
 * `reload`),所以只有一套实现 `next/agent-rules-next.ts`,由 `agent-rules-source.ts` 经 `chooseBackend({ next })` 挑。
 *
 * 一条规则 = 后端说的一只 agent:五只内置(每种会话一只),加用户在规则文件夹里放的 Markdown 文件(开头写能用于哪几种会话、模型与
 * 工具挑选,正文是给模型的话)。五种会话各选一条启用,空着(null)用这一种的内置那条。
 */

export type AgentRuleKind = 'chat' | 'coding' | 'project' | 'thread' | 'channel'

/** 五种会话,界面上的次序。 */
export const AGENT_RULE_KINDS: readonly AgentRuleKind[] = ['chat', 'coding', 'project', 'thread', 'channel']

export interface AgentRuleCard {
  readonly name: string
  readonly builtin: boolean
  /** 规则文件的绝对路径(内置的为 null)。 */
  readonly file: string | null
  readonly kinds: readonly AgentRuleKind[]
  readonly providerId: string | null
  readonly modelId: string | null
  /** 写在文件里、但这台机器上没有的工具或工具集合。 */
  readonly unknown: readonly string[]
  /** 解析出来的问题(非空 = 这条启用不了)。 */
  readonly problems: readonly string[]
}

export interface AgentRulesView {
  /** 规则文件夹(绝对路径)。 */
  readonly dir: string
  /** 五种会话各启用着哪条(null = 内置那条)。 */
  readonly active: Readonly<Record<AgentRuleKind, string | null>>
  readonly rules: readonly AgentRuleCard[]
}

export interface AgentRulesBackend {
  /** 一个工作区一格(启用着哪条是按工作区分的)。 */
  view(spaceId: string): Query<AgentRulesView>
  /** 给一种会话换一条规则(null = 回到内置)。乐观换,失败回滚(原话在 mutation 的 `error`)。忙态格子是会话种类。 */
  readonly activate: Mutation<{ readonly kind: AgentRuleKind; readonly name: string | null; readonly spaceId: string }, void>
  /** 重新读一遍规则文件夹(新放进去的文件要靠它)。 */
  readonly reload: Mutation<void, void>
}

/** 这条规则能不能启用到这一种会话(没有问题、而且写了能用于它)。 */
export function ruleUsableFor(rule: AgentRuleCard, kind: AgentRuleKind): boolean {
  return rule.problems.length === 0 && rule.kinds.includes(kind)
}
