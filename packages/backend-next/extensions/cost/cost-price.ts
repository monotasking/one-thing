import type { ModelPrice } from '@onething/contract/models'
import type { Usage } from '@onething/contract/session-records'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { CostRequest, TokenRates } from './cost-request.js'

const TOKENS_PER_PRICE = 1_000_000

export function ratesOf(price: ModelPrice, inputTokens: number, multiplier = 1): TokenRates {
  const crossed = (price.longContext ?? []).filter((tier) => inputTokens > tier.aboveInputTokens).sort((a, b) => b.aboveInputTokens - a.aboveInputTokens)
  const tier = crossed[0] ?? price
  return {
    input: tier.input * multiplier,
    output: tier.output * multiplier,
    cacheRead: (tier.cacheRead ?? tier.input) * multiplier,
    cacheWrite: (tier.cacheWrite ?? tier.input) * multiplier,
  }
}

export function usdOf(rates: TokenRates, usage: Usage): number {
  const read = usage.cachedInputTokens ?? 0
  const written = usage.cacheWriteInputTokens ?? 0
  const uncached = Math.max(0, usage.inputTokens - read - written)
  return (uncached * rates.input + read * rates.cacheRead + written * rates.cacheWrite + usage.outputTokens * rates.output) / TOKENS_PER_PRICE
}

export function ratesAt(api: ExtensionApi, spaceId: string, request: Pick<CostRequest, 'providerId' | 'modelId' | 'usage'>, time: number): TokenRates | null {
  const provider = api.providers.inSpace(spaceId).find((one) => one.provider.id === request.providerId)?.provider
  const model = provider?.model(request.modelId) ?? null
  if (provider === undefined || model === null || model.estimated?.includes('price')) return null
  return ratesOf(model.pricePerMillionTokens, request.usage.inputTokens, provider.priceMultiplierAt(request.modelId, time))
}
