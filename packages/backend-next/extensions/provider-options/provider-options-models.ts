import { ContractError } from '@onething/contract/contract-define'
import type { Provider } from '@onething/backend-next/extension'
import type { ProviderChoice } from './provider-options-settings.js'

export const SHOW_ALL_UP_TO = 20

type Listing = Pick<Provider, 'id' | 'models' | 'catalog'>

export interface ShownModels {
  readonly models: string[]
  readonly defaultModel: string | null
}

export function shownModelsOf(provider: Listing, choice: ProviderChoice): ShownModels {
  const listed = provider.models().map((model) => model.id)
  const recommended = provider.catalog().map((model) => model.id).filter((id) => listed.includes(id))
  const kept = new Set(choice.models)
  const chosen = listed.filter((id) => kept.has(id))
  const untouched = listed.length <= SHOW_ALL_UP_TO || recommended.length === 0 ? listed : recommended
  const models = chosen.length > 0 ? chosen : untouched
  const wanted = choice.defaultModel !== undefined && models.includes(choice.defaultModel) ? choice.defaultModel : undefined
  return { models, defaultModel: wanted ?? recommended.find((id) => models.includes(id)) ?? models[0] ?? null }
}

export function withModelShown(provider: Listing, choice: ProviderChoice, modelId: string, shown: boolean): ProviderChoice {
  requireListed(provider, modelId)
  const current = shownModelsOf(provider, choice).models
  const kept = new Set([...(choice.models ?? []), ...current])
  if (shown) return { ...choice, models: [...kept.add(modelId)] }
  if (!current.includes(modelId)) return choice
  if (current.length === 1) throw new ContractError('LAST_MODEL', `${provider.id} 至少要留一个模型`)
  kept.delete(modelId)
  const { defaultModel, ...rest } = choice
  return { ...rest, models: [...kept], ...(defaultModel === undefined || defaultModel === modelId ? {} : { defaultModel }) }
}

export function withDefaultModel(provider: Listing, choice: ProviderChoice, modelId: string): ProviderChoice {
  requireListed(provider, modelId)
  const shown = shownModelsOf(provider, choice).models.includes(modelId)
  return { ...(shown ? choice : withModelShown(provider, choice, modelId, true)), defaultModel: modelId }
}

function requireListed(provider: Listing, modelId: string): void {
  if (!provider.models().some((model) => model.id === modelId)) throw new ContractError('MODEL_NOT_FOUND', `${provider.id} 的模型目录里没有 ${modelId}`)
}
