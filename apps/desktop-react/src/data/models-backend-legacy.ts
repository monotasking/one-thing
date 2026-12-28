import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import type {
  OpenRouterModel,
  ProviderInfo,
  SpaceProviderSettings,
} from '@shared/ipc/providers'
import { priceOf } from '../providers/projection'
import { createQuery, createQueryFamily, useAsyncPending, useQuery } from './kernel'
import { modelsPort } from './models-port'
import { useSessionsSource } from './sessions-source'
import { catalogKey, catalogQuery } from '../providers/catalog-query'
import { settingsKey, settingsMutation, useProviderSettings } from '../providers/store'
import type { ThinkingRung } from '../providers/store'
import { findSession } from '../expose/projection'
import { t } from '../i18n'
import { currentSpaceId, subscribeCurrentSpace, useCurrentSpaceId } from '../workspace/current'
import { resolveSpaceProviderSettings } from '../providers/space-settings'
import { buildProviderGroups, EMPTY_PREFS } from './models-view'
import type { CatalogModel, ModelCapabilities, ModelSelection, ProviderOption, ProviderPrefs } from './models-view'
import type { ModelsBackend, ModelsReads, SessionModelFact } from './models-backend'


export interface ProviderPrefsFacts {
  prefs: ProviderPrefs
  custom: readonly ProviderOption[]
}


export function toProviderOption(info: ProviderInfo): ProviderOption {
  const name = (info.name ?? '').trim()
  return { id: info.id, name: name || info.id, ...(info.family ? { family: info.family } : {}) }
}

export function contextLengthOf(model: OpenRouterModel): number | null {
  if (model.effective) return model.effective.contextLength
  const direct = model.context_length
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) return direct
  const fallback = model.top_provider?.context_length
  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0) return fallback
  return null
}

function toThinking(model: OpenRouterModel): Omit<CatalogModel, 'id' | 'contextLength' | 'pricing'> {
  return {
    thinkingLevels: model.thinkingLevels ?? null,
    thinkingToggleable: model.thinkingToggleable ?? false,
    thinkingDefaultOn: model.thinkingDefaultOn ?? false,
    thinkingDefaultLevel: model.thinkingDefaultLevel ?? null,
    thinkingDisabledLevel: model.thinkingDisabledLevel,
    thinkingLevelLabels: model.thinkingLevelLabels,
  }
}

export function catalogKindOf(model: OpenRouterModel): 'agent' | 'model' {
  const acp = (model.providerMetadata as { acp?: { agent?: unknown } } | undefined)?.acp
  return acp?.agent === true ? 'agent' : 'model'
}

const FILE_INPUT_MODALITIES = ['pdf', 'file']

export function capabilitiesOf(model: OpenRouterModel): ModelCapabilities {
  const effective = model.effective?.capabilities
  const input = model.architecture?.input_modalities ?? []
  const output = model.architecture?.output_modalities ?? []
  const params = model.supported_parameters ?? []
  const pick = (key: 'vision' | 'tools' | 'reasoning' | 'imageOutput' | 'fileInput', derived: boolean | null): boolean | null =>
    effective ? effective[key] ?? null : derived
  return {
    vision: pick('vision', input.length ? input.includes('image') : null),
    tools: pick('tools', params.length ? params.includes('tools') : null),
    reasoning: pick('reasoning', params.length ? params.includes('reasoning') : null),
    imageOutput: pick('imageOutput', output.length ? output.includes('image') : null),
    fileInput: pick(
      'fileInput',
      input.length ? input.some((m) => FILE_INPUT_MODALITIES.includes(m.toLowerCase())) : null,
    ),
    embedding: output.length ? output.includes('embeddings') || output.includes('embedding') : null,
  }
}

export function toCatalogModels(models: readonly OpenRouterModel[]): CatalogModel[] {
  return models.map((model) => ({
    id: model.id,
    contextLength: contextLengthOf(model),
    pricing: priceOf(model),
    capabilities: capabilitiesOf(model),
    ...toThinking(model),
    ...(catalogKindOf(model) === 'agent' ? { kind: 'agent' as const } : {}),
  }))
}

export function toProviderPrefs(ai: SpaceProviderSettings | undefined): ProviderPrefs {
  const configs: ProviderPrefs['configs'] = {}
  for (const [id, config] of Object.entries(ai?.providers ?? {})) {
    configs[id] = {
      enabled: config?.enabled,
      selectedModels: Array.isArray(config?.selectedModels) ? config.selectedModels : [],
      model: (config?.model ?? '').trim(),
      thinking: config?.thinkingByModel ?? {},
      thinkingEffort: config?.thinkingEffortByModel ?? {},
    }
  }
  for (const custom of ai?.customProviders ?? []) {
    const model = (custom.model ?? '').trim()
    const existing = configs[custom.id]
    const selectedModels = existing?.selectedModels.length
      ? existing.selectedModels
      : model
        ? [model]
        : []
    configs[custom.id] = {
      enabled: existing?.enabled,
      selectedModels,
      model,
      thinking: custom.thinkingByModel ?? existing?.thinking ?? {},
      thinkingEffort: custom.thinkingEffortByModel ?? existing?.thinkingEffort ?? {},
    }
  }
  return { defaultProvider: (ai?.provider ?? '').trim(), configs }
}

export function customProviderOptionsOf(ai: SpaceProviderSettings | undefined): ProviderOption[] {
  return (ai?.customProviders ?? []).map((custom) => ({
    id: custom.id,
    name: (custom.name ?? '').trim() || custom.id,
  }))
}

export function mergeProviderOptions(
  builtin: readonly ProviderOption[],
  custom: readonly ProviderOption[],
): readonly ProviderOption[] {
  if (custom.length === 0) return builtin
  const extra = custom.filter((c) => !builtin.some((b) => b.id === c.id))
  if (extra.length === 0) return builtin
  return [...builtin, ...extra]
}


const NO_PROVIDERS: readonly ProviderOption[] = []
const EMPTY_FACTS: ProviderPrefsFacts = { prefs: EMPTY_PREFS, custom: NO_PROVIDERS }
const EMPTY_CATALOG: Readonly<Record<string, CatalogModel[]>> = {}

export const prefsQuery = createQueryFamily<ProviderPrefsFacts>('models.prefs', async (ctx) => {
  const port = await modelsPort()
  const [settings, global] = await Promise.all([
    port.readProviderSettings(ctx.key),
    port.readSettings().catch(() => undefined),
  ])
  const ai = settings.success
    ? resolveSpaceProviderSettings(settings.ai, global?.success ? global.settings : undefined)
    : undefined
  if (!ai) return EMPTY_FACTS
  return { prefs: toProviderPrefs(ai), custom: customProviderOptionsOf(ai) }
})

export const providersQuery = createQuery<readonly ProviderOption[]>(
  'models.providers',
  async () => {
    const port = await modelsPort()
    const response = await port.listProviders()
    if (!response.success) throw new Error(response.error || 'providers.list 未成功')
    return (response.providers ?? []).map(toProviderOption)
  },
)

function prefsFacts(): ProviderPrefsFacts {
  return prefsQuery.get(currentSpaceId()).get().data ?? EMPTY_FACTS
}

function providerOptions(): readonly ProviderOption[] {
  return mergeProviderOptions(providersQuery.get().data ?? NO_PROVIDERS, prefsFacts().custom)
}

export async function ensureCatalog(providerId: string): Promise<void> {
  if (!providerId) return
  await catalogQuery.get(catalogKey(providerId)).ensure()
}

export async function ensureVisibleCatalogs(current: ModelSelection | null): Promise<void> {
  await providersQuery.ensure()
  const groups = buildProviderGroups(providerOptions(), prefsFacts().prefs, EMPTY_CATALOG, current)
  await Promise.all(groups.map((group) => catalogQuery.get(catalogKey(group.id)).ensure()))
}


let started = false
let unsubscribeSpace: (() => void) | undefined

async function start(): Promise<void> {
  if (started) return
  started = true
  unsubscribeSpace?.()
  unsubscribeSpace = subscribeCurrentSpace(() => {
    void prefsQuery.get(currentSpaceId()).refetch()
  })
  const port = await modelsPort()
  await port.ready()
  await prefsQuery.get(currentSpaceId()).ensure()
}

async function refresh(): Promise<void> {
  await prefsQuery.get(currentSpaceId()).refetch()
}

function reset(): void {
  started = false
  unsubscribeSpace?.()
  unsubscribeSpace = undefined
  prefsQuery.reset()
  providersQuery.reset()
}


async function setSessionModel(sessionId: string, provider: string, model: string): Promise<void> {
  const port = await modelsPort()
  const response = await port.updateSessionModel(sessionId, provider, model)
  if (!response.success) throw new Error(response.error || t('model.switchFailed'))
}

async function confirmSessionModel(): Promise<void> {
  await useSessionsSource.getState().refresh()
}

async function rememberDefault(provider: string, model: string): Promise<void> {
  await useProviderSettings.getState().setDefaultModel(provider, model)
}

async function setThinking(selection: ModelSelection, rung: ThinkingRung): Promise<void> {
  await useProviderSettings.getState().setThinkingEffort(selection.provider, selection.model, rung)
}


function useSpaceId(): string {
  return useCurrentSpaceId()
}

export function useProviderPrefs(): ProviderPrefs {
  return useQuery(prefsQuery.get(useSpaceId())).data?.prefs ?? EMPTY_PREFS
}

export function useProviderOptions(): readonly ProviderOption[] {
  const builtin = useQuery(providersQuery).data ?? NO_PROVIDERS
  const custom = useQuery(prefsQuery.get(useSpaceId())).data?.custom ?? NO_PROVIDERS
  return useMemo(() => mergeProviderOptions(builtin, custom), [builtin, custom])
}

export function useCatalogRecord(
  providerIds: readonly string[],
): Readonly<Record<string, CatalogModel[]>> {
  const key = providerIds.join('\n')
  const ids = useMemo(() => (key ? key.split('\n') : []), [key])
  const spaceId = useSpaceId()
  const cache = useRef<{
    key: string | null
    revs: string
    value: Readonly<Record<string, CatalogModel[]>>
  }>({ key: null, revs: '', value: EMPTY_CATALOG })

  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = ids.map((id) => catalogQuery.get(catalogKey(id, spaceId)).subscribe(listener))
      return () => {
        for (const off of offs) off()
      }
    },
    [ids, spaceId],
  )

  const snapshot = useCallback(() => {
    const revs = ids
      .map((id) => `${id}:${catalogQuery.get(catalogKey(id, spaceId)).get().dataRev}`)
      .join('\n')
    const held = cache.current
    const identity = `${spaceId}\n${key}`
    if (held.key === identity && held.revs === revs) return held.value
    const value: Record<string, CatalogModel[]> = {}
    for (const id of ids) {
      const models = catalogQuery.get(catalogKey(id, spaceId)).get().data
      if (models) value[id] = toCatalogModels(models)
    }
    cache.current = { key: identity, revs, value }
    return value
  }, [ids, key, spaceId])

  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

function useSessionModel(sessionId: string): SessionModelFact | undefined {
  const sessions = useSessionsSource((st) => st.sessions)
  return useMemo(() => findSession(sessions, sessionId), [sessions, sessionId])
}

function useThinkingSaving(selection: ModelSelection | null): boolean {
  return useAsyncPending(
    settingsMutation,
    selection ? settingsKey.model(selection.provider, selection.model) : '',
  )
}

const reads: ModelsReads = {
  useSpaceOf: () => undefined,
  useSessionModel,
  useProviderOptions,
  useProviderPrefs,
  useCatalogRecord,
  useThinkingSaving,
}

export const legacyModelsBackend: ModelsBackend = {
  start,
  refresh,
  ensureCatalog,
  recheckInstalledModels: async () => undefined,
  ensureVisibleCatalogs,
  setSessionModel,
  confirmSessionModel,
  rememberDefault,
  setThinking,
  reset,
  reads,
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    reset()
  })
}
