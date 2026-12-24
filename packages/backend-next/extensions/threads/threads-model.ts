import type { ModelInfo } from '@onething/backend-next/extension'

export const MODEL_LIST_LIMIT = 40

export interface NamedModel {
  readonly providerId: string
  readonly providerName: string
  readonly modelId: string
  readonly price: string | null
}

export type PickedModel = { readonly found: NamedModel } | { readonly found: null; readonly candidates: readonly NamedModel[] }

export function pickModel(query: string, models: readonly NamedModel[]): PickedModel {
  const wanted = query.toLowerCase()
  const words = wanted.split(/\s+/)
  const ways: readonly ((model: NamedModel) => boolean)[] = [
    (model) => fullName(model) === wanted,
    (model) => model.modelId.toLowerCase() === wanted,
    (model) => words.every((word) => `${model.providerName.toLowerCase()} ${fullName(model)}`.includes(word)),
  ]
  for (const matches of ways) {
    const candidates = models.filter(matches)
    if (candidates.length === 1) return { found: candidates[0] }
    if (candidates.length > 1) return { found: null, candidates }
  }
  return { found: null, candidates: [] }
}

export function priceText({ pricePerMillionTokens: { input, output }, estimated }: ModelInfo): string {
  return estimated?.includes('price') === true ? '价格不知道' : `每百万 token 输入 $${input}、输出 $${output}`
}

function fullName({ providerId, modelId }: NamedModel): string {
  return `${providerId}/${modelId}`.toLowerCase()
}
