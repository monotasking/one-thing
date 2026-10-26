import type { ContractClient } from '@onething/client-next/client-next-client'
import { agentContract, type AgentCard, type AgentContract } from '@onething/contract/agent'
import type { AgentRuleCard, AgentRulesBackend, AgentRulesView } from '../agent-rules-backend'
import { createMutation, createQueryFamily, type Mutation, type Query, type QueryFamily } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **「对话规则」的新后端那一套**(10-26;接缝 `../agent-rules-backend.ts`)。
 *
 *  · **读**:`agent.list({ spaceId })`,一个工作区一格;卡片只留界面要的几格(指令原文与工具挑选不上屏);
 *  · **换**:`agent.activate`,乐观换那一格、失败回滚;成了对账;
 *  · **重读**:`agent.reload`,成了所有格对账;
 *  · **推送**:`settings.changed`(那一节是 `agent`,别处 —— CLI、另一扇窗 —— 换了启用的那条)→ 对账;流重新接上那一拍 → 对账。
 *    规则文件改了后端自己重读、但不推信号,所以页上那颗「重新读取」也顺带对账。第一次取数时才订,`close()` 退订。
 */

export type NextAgentRulesFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextAgentRulesDeps {
  readonly agent: () => Promise<ContractClient<AgentContract>>
  readonly stream: () => NextAgentRulesFeed
}

const DEFAULT_DEPS: NextAgentRulesDeps = { agent: () => nextApi(agentContract), stream: nextStream }

export function ruleCardOf(card: AgentCard): AgentRuleCard {
  return {
    name: card.name,
    builtin: card.builtin,
    file: card.file,
    kinds: card.kinds,
    providerId: card.providerId,
    modelId: card.modelId,
    unknown: card.unknown,
    problems: card.problems,
  }
}

export class NextAgentRulesBackend implements AgentRulesBackend {
  readonly #deps: NextAgentRulesDeps
  readonly #views: QueryFamily<AgentRulesView>
  readonly activate: AgentRulesBackend['activate']
  readonly reload: Mutation<void, void>
  #offs: Array<() => void> | undefined

  constructor(deps: NextAgentRulesDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#views = createQueryFamily<AgentRulesView>('agentRules.next.view', async (ctx) => {
      this.#listen()
      const listed = await (await deps.agent()).queries.list({ spaceId: ctx.key })
      return { dir: listed.dir, active: listed.active, rules: listed.agents.map(ruleCardOf) }
    })
    this.activate = createMutation('agentRules.next.activate', {
      key: (input) => input.kind,
      optimistic: (input) => this.#views.get(input.spaceId).patch((prev) => prev && { ...prev, active: { ...prev.active, [input.kind]: input.name } }),
      run: async (input) => {
        await (await deps.agent()).commands.activate({ kind: input.kind, name: input.name, spaceId: input.spaceId })
      },
      settle: (_result, input) => this.#views.invalidate(input.spaceId),
    })
    this.reload = createMutation('agentRules.next.reload', {
      run: async () => {
        await (await deps.agent()).commands.reload({})
      },
      settle: () => this.#views.invalidate(),
    })
  }

  view(spaceId: string): Query<AgentRulesView> {
    return this.#views.get(spaceId)
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('settings.changed', (payload) => {
        if ((payload as { id?: unknown } | null)?.id === 'agent') this.#views.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (!first) this.#views.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.#views.reset()
    this.activate.reset()
    this.reload.reset()
  }
}
