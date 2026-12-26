import { isProviderEnabledIn, providerFamilyLookupOf } from '@onething/backend-client/model/provider-model'
import { resolveReasoningEffort } from '@shared/reasoning-effort'
import type { ThinkingEffort } from '@shared/ipc/providers'
import type { ProviderFamilyInfo } from '@shared/provider-families'


export interface ProviderOption {
  id: string
  name: string
  family?: ProviderFamilyInfo
  section?: string
  tag?: string
}

export function isFreePrice(price: { readonly input: number; readonly output: number }): boolean {
  return price.input === 0 && price.output === 0
}

export interface ModelCapabilities {
  vision: boolean | null
  tools: boolean | null
  reasoning: boolean | null
  imageOutput: boolean | null
  fileInput: boolean | null
  embedding: boolean | null
}

export interface CatalogModel {
  id: string
  contextLength: number | null
  pricing: { input: number; output: number } | null
  free?: boolean
  capabilities?: ModelCapabilities
  thinkingLevels: ThinkingEffort[] | null
  thinkingToggleable: boolean
  thinkingDefaultOn: boolean
  thinkingDefaultLevel: ThinkingEffort | null
  thinkingDisabledLevel?: ThinkingEffort | null
  thinkingLevelLabels?: Partial<Record<ThinkingEffort, string>>
  kind?: 'agent' | 'model'
}

export interface ModelOption extends Omit<CatalogModel, 'id'> {
  model: string
}

export interface ProviderGroup {
  id: string
  provider: string
  models: ModelOption[]
  section?: string
  tag?: string
}

export type SessionThinking = 'off' | 'on' | ThinkingEffort

export interface ModelSelection {
  provider: string
  model: string
  spaceId?: string
  thinking?: SessionThinking
}

export interface ProviderModelPrefs {
  enabled?: boolean
  selectedModels: string[]
  model: string
  thinking: Record<string, boolean>
  thinkingEffort: Record<string, ThinkingEffort>
}

export interface ProviderPrefs {
  defaultProvider: string
  configs: Record<string, ProviderModelPrefs>
}

export function modelIdsOf(
  prefs: ProviderPrefs,
  providerId: string,
  current: ModelSelection | null,
): string[] {
  const ids = [...(prefs.configs[providerId]?.selectedModels ?? [])]
  if (current && current.provider === providerId && current.model && !ids.includes(current.model)) {
    ids.unshift(current.model)
  }
  return ids
}

export function buildProviderGroups(
  providers: readonly ProviderOption[],
  prefs: ProviderPrefs,
  catalog: Readonly<Record<string, CatalogModel[]>>,
  current: ModelSelection | null,
): ProviderGroup[] {
  const groups: ProviderGroup[] = []
  const familyOf = providerFamilyLookupOf(providers)
  for (const provider of providers) {
    if (!isProviderEnabledIn(prefs.configs, provider.id, familyOf)) continue
    const ids = modelIdsOf(prefs, provider.id, current)
    if (ids.length === 0) continue
    const models = catalog[provider.id] ?? []
    groups.push({
      id: provider.id,
      provider: provider.name,
      ...(provider.section !== undefined ? { section: provider.section } : {}),
      ...(provider.tag !== undefined ? { tag: provider.tag } : {}),
      models: ids.map((id) => {
        const entry = models.find((model) => model.id === id)
        return { model: id, ...readingsOf(entry) }
      }),
    })
  }
  return groups
}

export const UNKNOWN_MODEL_READINGS: Omit<CatalogModel, 'id'> = {
  contextLength: null,
  pricing: null,
  thinkingLevels: null,
  thinkingToggleable: false,
  thinkingDefaultOn: false,
  thinkingDefaultLevel: null,
}

export function readingsOf(entry: CatalogModel | undefined): Omit<CatalogModel, 'id'> {
  if (!entry) return UNKNOWN_MODEL_READINGS
  return {
    contextLength: entry.contextLength,
    pricing: entry.pricing,
    ...(entry.free ? { free: true } : {}),
    ...(entry.capabilities ? { capabilities: entry.capabilities } : {}),
    thinkingLevels: entry.thinkingLevels,
    thinkingToggleable: entry.thinkingToggleable,
    thinkingDefaultOn: entry.thinkingDefaultOn,
    thinkingDefaultLevel: entry.thinkingDefaultLevel,
    thinkingDisabledLevel: entry.thinkingDisabledLevel,
    thinkingLevelLabels: entry.thinkingLevelLabels,
    ...(entry.kind === 'agent' ? { kind: 'agent' as const } : {}),
  }
}

export function defaultSelectionOf(prefs: ProviderPrefs): ModelSelection | null {
  const provider = prefs.defaultProvider
  if (!provider) return null
  const model = prefs.configs[provider]?.model ?? ''
  return model ? { provider, model } : null
}

export function resolveModelSelection(
  optimistic: Readonly<Record<string, ModelSelection>>,
  sessionId: string | null,
  session: { provider: string | null; model: string | null } | undefined,
  pending: ModelSelection | null,
  prefs: ProviderPrefs,
): ModelSelection | null {
  if (sessionId && optimistic[sessionId]) return optimistic[sessionId]
  if (session?.model) return { provider: session.provider ?? '', model: session.model }
  if (!sessionId && pending) return pending
  return defaultSelectionOf(prefs)
}

export interface ThinkingState {
  levelLabels?: Partial<Record<ThinkingEffort, string>>
  supported: boolean
  on: boolean
  level: ThinkingEffort | null
  levels: readonly ThinkingEffort[]
  toggleable: boolean
  explicit: boolean
}

export const NO_THINKING: ThinkingState = {
  supported: false,
  on: false,
  level: null,
  levels: [],
  toggleable: false,
  explicit: false,
}

export function thinkingStateOf(
  readings: Pick<
    CatalogModel,
    'thinkingLevels' | 'thinkingToggleable' | 'thinkingDefaultOn' | 'thinkingDefaultLevel' |
    'thinkingDisabledLevel' | 'thinkingLevelLabels'
  >,
  config: Pick<ProviderModelPrefs, 'thinking' | 'thinkingEffort'> | undefined,
  modelId: string,
): ThinkingState {
  const levels = readings.thinkingLevels
  if (!levels) return NO_THINKING
  const chosen = config?.thinking?.[modelId]
  const on = !readings.thinkingToggleable || (chosen ?? readings.thinkingDefaultOn)
  const effort = chosen === true ? config?.thinkingEffort?.[modelId] : undefined
  const requestedLevel = chosen === false && !readings.thinkingToggleable
    ? readings.thinkingDisabledLevel ?? readings.thinkingDefaultLevel
    : effort
  const level = levels.length === 0 ? null : resolveReasoningEffort(
    requestedLevel ?? undefined, levels, readings.thinkingDefaultLevel ?? levels[levels.length - 1],
  )
  return {
    ...(readings.thinkingLevelLabels ? { levelLabels: readings.thinkingLevelLabels } : {}),
    supported: true,
    on,
    level: on ? level : null,
    levels,
    toggleable: readings.thinkingToggleable,
    explicit: chosen !== undefined,
  }
}

export function contextWindowOf(
  catalog: Readonly<Record<string, CatalogModel[]>>,
  selection: ModelSelection | null,
): number | null {
  if (!selection?.provider || !selection.model) return null
  return catalog[selection.provider]?.find((m) => m.id === selection.model)?.contextLength ?? null
}

export function withThinkingConfigured(
  config: ProviderModelPrefs,
  modelId: string,
  configured: SessionThinking | null,
): ProviderModelPrefs {
  const thinking = { ...config.thinking }
  const thinkingEffort = { ...config.thinkingEffort }
  delete thinking[modelId]
  delete thinkingEffort[modelId]
  if (configured === 'off') thinking[modelId] = false
  else if (configured !== null) {
    thinking[modelId] = true
    if (configured !== 'on') thinkingEffort[modelId] = configured
  }
  return { ...config, thinking, thinkingEffort }
}

export const EMPTY_PREFS: ProviderPrefs = { defaultProvider: '', configs: {} }
