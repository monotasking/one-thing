import type { ContractClient } from '@onething/client-next/client-next-client'
import { agentContract, type AgentCard, type AgentContract } from '@onething/contract/agent'
import type { AgentRuleCard, AgentRulesBackend, AgentRulesView } from '../agent-rules-backend'
import { createMutation, createQueryFamily, type Mutation, type Query, type QueryFamily } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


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
