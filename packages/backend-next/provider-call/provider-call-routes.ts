import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { modelsContract, type ModelCard, type ProviderCard } from '@onething/contract/models'
import { invalidInput } from '@onething/backend-next/http-server'
import type { ModelInfo, Provider } from '@onething/backend-next/provider'
import type { ProviderRegistry } from './provider-call-registry.js'
import type { ModelThinking } from './provider-call-thinking.js'

export function modelsRoutes(providers: ProviderRegistry, thinking: ModelThinking): Hono {
  const app = new Hono()
  const cardOf = (provider: Provider, model: ModelInfo): ModelCard => ({
    providerId: provider.id,
    id: model.id,
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxOutputTokens,
    pricePerMillionTokens: model.pricePerMillionTokens,
    tokenizer: provider.tokenizer(model.id)?.method ?? null,
    thinking: { levels: [...model.thinking.levels], default: model.thinking.default, configured: thinking.levelFor(provider.id, model.id) },
    inputs: { image: model.inputs.image, document: model.inputs.document },
    source: 'builtin',
  })
  app.post('/api/models/list', zValidator('json', modelsContract.queries.list.input, invalidInput), (c) => {
    const wanted = c.req.valid('json').providerId
    const listed = providers.list().filter((provider) => wanted === undefined || provider.id === wanted)
    const cards: ProviderCard[] = listed.map((provider) => ({ id: provider.id, capabilities: provider.capabilities }))
    return c.json({ providers: cards, models: listed.flatMap((provider) => provider.models().map((model) => cardOf(provider, model))) })
  })
  app.post('/api/models/setThinking', zValidator('json', modelsContract.commands.setThinking.input, invalidInput), async (c) => {
    const { providerId, modelId, level } = c.req.valid('json')
    const { provider, model } = await thinking.set(providerId, modelId, level)
    return c.json(cardOf(provider, model))
  })
  return app
}
