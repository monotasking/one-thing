import type { ModelEffectiveFacts, OpenRouterModel, ProviderConfig } from '@shared/ipc/providers'
import {
  effectiveModelFactsOf,
  onethingModelOverrideFactsOf,
} from '@onething/backend/provider'
import type { CatalogModel, ModelOption, ProviderModelPrefs } from '../models-source'

export function openRouterModel(
  id: string,
  contextLength: number,
  extra: Partial<OpenRouterModel> = {},
): OpenRouterModel {
  return {
    id,
    name: id,
    context_length: contextLength,
    architecture: { modality: '', input_modalities: [], output_modalities: [], tokenizer: '' },
    pricing: { prompt: '0', completion: '0', request: '0', image: '0' },
    top_provider: { context_length: 0, max_completion_tokens: 0, is_moderated: false },
    supported_parameters: [],
    ...extra,
  } as unknown as OpenRouterModel
}

export function catalogModel(
  id: string,
  contextLength: number | null,
  extra: Partial<Omit<CatalogModel, 'id' | 'contextLength'>> = {},
): CatalogModel {
  return {
    id,
    contextLength,
    pricing: null,
    thinkingLevels: null,
    thinkingToggleable: false,
    thinkingDefaultOn: false,
    thinkingDefaultLevel: null,
    ...extra,
  }
}

export function modelOption(
  model: string,
  contextLength: number | null,
  extra: Partial<Omit<ModelOption, 'model' | 'contextLength'>> = {},
): ModelOption {
  const { id: _id, ...readings } = catalogModel(model, contextLength, extra)
  return { model, ...readings }
}

export function providerModelPrefs(partial: Partial<ProviderModelPrefs> = {}): ProviderModelPrefs {
  return {
    selectedModels: [],
    model: '',
    thinking: {},
    thinkingEffort: {},
    ...partial,
  }
}

type CatalogEntry = NonNullable<Parameters<typeof effectiveModelFactsOf>[0]['entry']>

function entryOfEnvelope(model: OpenRouterModel): CatalogEntry {
  if (model.source === 'manual') return { id: model.id, name: model.name, provider: 'fixture', source: 'manual' }
  const input = model.architecture?.input_modalities ?? []
  const output = model.architecture?.output_modalities ?? []
  const params = model.supported_parameters ?? []
  return {
    id: model.id,
    name: model.name,
    provider: 'fixture',
    ...(model.source === 'endpoint' ? { source: 'endpoint' as const } : {}),
    contextLength: model.context_length || model.top_provider?.context_length || 0,
    maxOutputTokens: model.top_provider?.max_completion_tokens || 0,
    supportsTools: params.includes('tools'),
    supportsVision: input.includes('image'),
    supportsReasoning: params.includes('reasoning'),
    supportsImageOutput: output.includes('image'),
    supportsTemperature: true,
    inputModalities: input,
    outputModalities: output,
    pricing: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

export function servedByBackend(
  models: readonly OpenRouterModel[],
  config?: Partial<ProviderConfig>,
): OpenRouterModel[] {
  return models.map((model) => ({
    ...model,
    effective: effectiveModelFactsOf({
      override: onethingModelOverrideFactsOf(config, model.id),
      entry: entryOfEnvelope(model),
    }) as ModelEffectiveFacts,
  }))
}
