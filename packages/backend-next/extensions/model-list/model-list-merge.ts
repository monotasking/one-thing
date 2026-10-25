import { NO_THINKING, type ListedModel, type ModelInfo, type Provider } from '@onething/backend-next/extension'

export const UNLISTED_MODEL_DEFAULTS = { contextWindow: 128_000, maxOutputTokens: 8_192, price: { input: 0, output: 0 }, inputs: { image: false, document: false } } as const

type EstimatedFact = NonNullable<ModelInfo['estimated']>[number]

export function chatModelsOf(provider: Provider, listed: readonly ListedModel[]): ListedModel[] {
  return listed.filter((entry) => !provider.notForChat.some((pattern) => pattern.test(entry.id)))
}

export function mergedModels(catalog: readonly ModelInfo[], listed: readonly ListedModel[]): ModelInfo[] {
  const rank = new Map(catalog.map((model, index) => [model.id, index]))
  const merged = new Map<string, ModelInfo>()
  for (const entry of listed) {
    if (merged.has(entry.id)) continue
    const known = catalog[rank.get(entry.id) ?? -1]
    merged.set(entry.id, known === undefined ? unlistedModelOf(entry) : {
      ...known,
      contextWindow: entry.contextWindow ?? known.contextWindow,
      maxOutputTokens: entry.maxOutputTokens ?? known.maxOutputTokens,
      pricePerMillionTokens: entry.pricePerMillionTokens ?? known.pricePerMillionTokens,
    })
  }
  const order = (model: ModelInfo): number => rank.get(model.id) ?? Number.MAX_SAFE_INTEGER
  return [...merged.values()].sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id))
}

function unlistedModelOf(entry: ListedModel): ModelInfo {
  const estimated: EstimatedFact[] = []
  if (entry.contextWindow === undefined) estimated.push('contextWindow')
  if (entry.maxOutputTokens === undefined) estimated.push('maxOutputTokens')
  if (entry.pricePerMillionTokens === undefined) estimated.push('price')
  return {
    id: entry.id,
    contextWindow: entry.contextWindow ?? UNLISTED_MODEL_DEFAULTS.contextWindow,
    maxOutputTokens: entry.maxOutputTokens ?? UNLISTED_MODEL_DEFAULTS.maxOutputTokens,
    pricePerMillionTokens: entry.pricePerMillionTokens ?? UNLISTED_MODEL_DEFAULTS.price,
    thinking: entry.thinking ?? NO_THINKING,
    inputs: entry.inputs ?? UNLISTED_MODEL_DEFAULTS.inputs,
    ...(estimated.length === 0 ? {} : { estimated }),
  }
}

export function adoptListed(provider: Provider, listed: readonly ListedModel[]): boolean {
  const chat = chatModelsOf(provider, listed)
  return provider.adoptModelList(chat.length === 0 ? null : mergedModels(provider.catalog(), chat))
}
