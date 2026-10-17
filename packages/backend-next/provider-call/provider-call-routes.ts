import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { modelsContract, type ModelCard, type ProviderCard } from '@onething/contract/models'
import { invalidInput } from '@onething/backend-next/http-server'
import type { ProviderRegistry } from './provider-call-registry.js'

export function modelsRoutes(providers: ProviderRegistry): Hono {
  const app = new Hono()
  app.post('/api/models/list', zValidator('json', modelsContract.queries.list.input, invalidInput), (c) => {
    const wanted = c.req.valid('json').providerId
    const listed = providers.list().filter((provider) => wanted === undefined || provider.id === wanted)
    const cards: ProviderCard[] = listed.map((provider) => ({ id: provider.id, capabilities: provider.capabilities }))
    const models: ModelCard[] = listed.flatMap((provider) => provider.models().map((model) => ({
      providerId: provider.id,
      id: model.id,
      contextWindow: model.contextWindow,
      maxOutputTokens: model.maxOutputTokens,
      pricePerMillionTokens: model.pricePerMillionTokens,
      tokenizer: provider.tokenizer(model.id)?.method ?? null,
      thinking: { levels: [...model.thinking.levels], default: model.thinking.default },
      inputs: { image: model.inputs.image, document: model.inputs.document },
      source: 'builtin' as const,
    })))
    return c.json({ providers: cards, models })
  })
  return app
}
