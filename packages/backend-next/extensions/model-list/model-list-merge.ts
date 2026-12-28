import { THINKING_LEVELS, type ModelThinking, type ThinkingLevel } from '@onething/contract/stages'
import { NO_THINKING, isThinkingEffort, thinkingByRule, type ListedModel, type ListedThinking, type ModelInfo, type Provider } from '@onething/backend-next/extension'

export const UNLISTED_MODEL_DEFAULTS = { contextWindow: 128_000, maxOutputTokens: 8_192, price: { input: 0, output: 0 }, inputs: { image: false, document: false } } as const

export type ReferenceLookup = (modelId: string) => ListedModel | undefined

type EstimatedFact = NonNullable<ModelInfo['estimated']>[number]

const ONLY_ON: readonly ThinkingLevel[] = ['on']
const FALLBACK_DEFAULTS: readonly ThinkingLevel[] = ['medium', 'high', 'on']

export function chatModelsOf(provider: Provider, listed: readonly ListedModel[]): ListedModel[] {
  return listed.filter((entry) => !provider.notForChat.some((pattern) => pattern.test(entry.id)))
}

export function thinkingFactsOf(thinking: ModelThinking): ListedThinking {
  if (thinking.levels.every((level) => level === 'off')) return { thinks: false }
  const graded = thinking.levels.filter(isThinkingEffort)
  return { thinks: true, ...(graded.length === 0 ? {} : { graded }), switchable: thinking.levels.includes('off'), default: thinking.default }
}

export function resolvedThinking(layers: readonly (ListedThinking | undefined)[]): ModelThinking {
  const said = layers.filter((layer): layer is ListedThinking => layer !== undefined)
  if (said.find((layer) => layer.thinks !== undefined)?.thinks !== true) return NO_THINKING
  const speaking = said.filter((layer) => layer.thinks !== false)
  const graded = speaking.find((layer) => layer.graded !== undefined && layer.graded.length > 0)?.graded ?? ONLY_ON
  const switchable = speaking.find((layer) => layer.switchable !== undefined)?.switchable ?? false
  const levels = THINKING_LEVELS.filter((level) => (level === 'off' ? switchable : graded.includes(level)))
  const wanted = speaking.map((layer) => (layer.default === 'on' && !levels.includes('on') ? 'high' : layer.default)).find((level) => level !== undefined && levels.includes(level))
  return { levels, default: wanted ?? FALLBACK_DEFAULTS.find((level) => levels.includes(level)) ?? levels[levels.length - 1] }
}

export function mergedModels(catalog: readonly ModelInfo[], listed: readonly ListedModel[], rules: Provider['thinkingRules'] = [], reference?: ReferenceLookup): ModelInfo[] {
  const rank = new Map(catalog.map((model, index) => [model.id, index]))
  const merged = new Map<string, ModelInfo>()
  for (const entry of listed) {
    if (merged.has(entry.id)) continue
    merged.set(entry.id, layeredModelOf(entry, reference?.(entry.id), catalog[rank.get(entry.id) ?? -1], rules))
  }
  const order = (model: ModelInfo): number => rank.get(model.id) ?? Number.MAX_SAFE_INTEGER
  return [...merged.values()].sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id))
}

function layeredModelOf(entry: ListedModel, reference: ListedModel | undefined, known: ModelInfo | undefined, rules: Provider['thinkingRules']): ModelInfo {
  const estimated: EstimatedFact[] = []
  const first = <T>(fact: EstimatedFact | null, values: readonly (T | undefined)[], fallback: T): T => {
    const found = values.find((value) => value !== undefined)
    if (found !== undefined) return found
    if (fact !== null) estimated.push(fact)
    return fallback
  }
  const maxImages = entry.maxImages ?? reference?.maxImages ?? known?.maxImages
  const tools = entry.tools ?? reference?.tools ?? known?.tools
  const imageOutput = entry.imageOutput ?? reference?.imageOutput ?? known?.imageOutput
  const table = known?.thinking ?? thinkingByRule(rules, entry.id)
  return {
    id: entry.id,
    contextWindow: first('contextWindow', [entry.contextWindow, reference?.contextWindow, known?.contextWindow], UNLISTED_MODEL_DEFAULTS.contextWindow),
    maxOutputTokens: first('maxOutputTokens', [entry.maxOutputTokens, reference?.maxOutputTokens, known?.maxOutputTokens], UNLISTED_MODEL_DEFAULTS.maxOutputTokens),
    pricePerMillionTokens: first('price', [entry.pricePerMillionTokens, reference?.pricePerMillionTokens, known?.pricePerMillionTokens], UNLISTED_MODEL_DEFAULTS.price),
    thinking: resolvedThinking([entry.thinking, reference?.thinking, table === undefined ? undefined : thinkingFactsOf(table)]),
    inputs: first(null, [entry.inputs, reference?.inputs, known?.inputs], UNLISTED_MODEL_DEFAULTS.inputs),
    ...(tools === undefined ? {} : { tools }),
    ...(imageOutput === undefined ? {} : { imageOutput }),
    ...(maxImages === undefined ? {} : { maxImages }),
    ...(estimated.length === 0 ? {} : { estimated }),
  }
}

export function adoptListed(provider: Provider, listed: readonly ListedModel[] | null, reference?: ReferenceLookup): boolean {
  const chat = listed === null ? [] : chatModelsOf(provider, listed)
  if (chat.length > 0) return provider.adoptModelList(mergedModels(provider.catalog(), chat, provider.thinkingRules, reference))
  provider.adoptModelList(reference === undefined ? null : mergedModels(provider.catalog(), provider.catalog().map((model) => ({ id: model.id })), provider.thinkingRules, reference))
  return false
}
