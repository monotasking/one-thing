import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { modelsContract, type ModelCard, type ProviderCard } from '@onething/contract/models'
import { invalidInput } from '@onething/backend-next/http-server'
import type { ModelInfo, Provider } from '@onething/backend-next/provider'
import type { Spaces } from '@onething/backend-next/space'
import type { ProviderRegistry } from './provider-call-registry.js'
import type { ModelThinking } from './provider-call-thinking.js'

export interface BalanceSupport {
  supports(spaceId: string, providerId: string): boolean
}

export function modelsRoutes(providers: ProviderRegistry, thinking: ModelThinking, spaces: Pick<Spaces, 'resolveLive'>, balances: BalanceSupport): Hono {
  const app = new Hono()
  const cardOf = (spaceId: string, provider: Provider, model: ModelInfo): ModelCard => ({
    providerId: provider.id,
    id: model.id,
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxOutputTokens,
    pricePerMillionTokens: model.pricePerMillionTokens,
    tokenizer: provider.tokenizer(model.id)?.method ?? null,
    thinking: { levels: [...model.thinking.levels], default: model.thinking.default, configured: thinking.levelFor(spaceId, provider.id, model.id) },
    inputs: { image: model.inputs.image, document: model.inputs.document },
    tools: model.tools ?? provider.capabilities.tools,
    imageOutput: model.imageOutput ?? provider.capabilities.imageOutput,
    source: 'builtin',
    estimated: [...(model.estimated ?? [])],
  })
  app.post('/api/models/list', zValidator('json', modelsContract.queries.list.input, invalidInput), (c) => {
    const { providerId: wanted, spaceId: requested, includeDisabled } = c.req.valid('json')
    const spaceId = spaces.resolveLive(requested)
    const listed = providers.list(spaceId, { includeDisabled: includeDisabled === true }).filter((provider) => wanted === undefined || provider.id === wanted)
    const cards: ProviderCard[] = listed.map((provider) => {
      const presentation = providers.presentationOf(spaceId, provider.id)
      return { id: provider.id, name: presentation?.name ?? provider.id, family: presentation?.family ?? provider.id, balance: balances.supports(spaceId, provider.id), billing: provider.billing, settings: presentation?.settings ?? null, capabilities: provider.capabilities, enabled: providers.enabled(spaceId, provider.id) }
    })
    return c.json({ providers: cards, models: listed.flatMap((provider) => provider.models().map((model) => cardOf(spaceId, provider, model))) })
  })
  app.post('/api/models/setThinking', zValidator('json', modelsContract.commands.setThinking.input, invalidInput), async (c) => {
    const { providerId, modelId, level, spaceId: requested } = c.req.valid('json')
    const spaceId = spaces.resolveLive(requested)
    const { provider, model } = await thinking.set(spaceId, providerId, modelId, level)
    return c.json(cardOf(spaceId, provider, model))
  })
  return app
}
