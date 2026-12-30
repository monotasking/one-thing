import { useEffect, useMemo } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { modelListContract, type ModelListContract } from '@onething/contract/model-list'
import { modelsContract, type ModelCard, type ModelsContract, type ProviderCard } from '@onething/contract/models'
import { providerOptionsContract, type ProviderOptionRow, type ProviderOptionsContract } from '@onething/contract/provider-options'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import type { ThinkingEffort, ThinkingLevel } from '@onething/contract/stages'
import type { TaskDescription } from '@onething/contract/task'
import type { ThinkingRung } from '../../providers/store'
import { familyNameOf, familyOrderOf } from '../../providers/model-services'
import { findSession } from '../../expose/projection'
import { t } from '../../i18n'
import { backendHas } from '../../platform/backend-capabilities'
import { notify } from '../../services/notify'
import { currentSpaceId, useCurrentSpaceId } from '../../workspace/current'
import { createMutation, createQueryFamily, useAsyncPending, useQuery } from '../kernel'
import type { Mutation, QueryFamily } from '../kernel'
import type { ModelsBackend, ModelsReads, SessionModelFact } from '../models-backend'
import { EMPTY_PREFS, isFreePrice, withThinkingConfigured } from '../models-view'
import type { CatalogModel, ModelSelection, ProviderModelPrefs, ProviderOption, ProviderPrefs } from '../models-view'
import { useSessionsSource } from '../sessions-source'
import { NextSessionTasks, nextSessionTasks, type NextStreamFeed } from './session-task-next'
import { useNewSessionModel, useNewSessionModels, type NewSessionModel } from './model-defaults-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'


export interface NextModelsDeps {
  readonly models: () => Promise<ContractClient<ModelsContract>>
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => NextStreamFeed
  readonly tasks?: () => NextSessionTasks
  readonly options?: () => Promise<ContractClient<ProviderOptionsContract>> | null
  readonly modelLists?: () => Promise<ContractClient<ModelListContract>> | null
}

const DEFAULT_DEPS: NextModelsDeps = {
  models: () => nextApi(modelsContract),
  session: () => nextApi(sessionContract),
  stream: nextStream,
  tasks: nextSessionTasks,
  options: () => (backendHas(providerOptionsContract.id) ? nextApi(providerOptionsContract) : null),
  modelLists: () => (backendHas(modelListContract.id) ? nextApi(modelListContract) : null),
}

export interface NextModelsFacts {
  readonly providers: readonly ProviderOption[]
  readonly prefs: ProviderPrefs
  readonly catalog: Readonly<Record<string, CatalogModel[]>>
}


type ThinkingReadings = Pick<
  CatalogModel,
  'thinkingLevels' | 'thinkingToggleable' | 'thinkingDefaultOn' | 'thinkingDefaultLevel'
>

export function thinkingReadingsOf(thinking: ModelCard['thinking']): ThinkingReadings {
  const levels = thinking.levels.filter((level): level is ThinkingEffort => level !== 'off' && level !== 'on')
  if (thinking.levels.every((level) => level === 'off')) {
    return { thinkingLevels: null, thinkingToggleable: false, thinkingDefaultOn: false, thinkingDefaultLevel: null }
  }
  return {
    thinkingLevels: levels,
    thinkingToggleable: thinking.levels.includes('off'),
    thinkingDefaultOn: thinking.default !== 'off',
    thinkingDefaultLevel: thinking.default === 'off' || thinking.default === 'on' ? null : thinking.default,
  }
}

export function catalogModelOf(card: ModelCard, billing: ProviderCard['billing']): CatalogModel {
  const { input, output } = card.pricePerMillionTokens
  const priced = billing !== 'plan' && !card.estimated.includes('price') && !(billing === 'unpriced' && isFreePrice({ input, output }))
  return {
    id: card.id,
    contextLength: card.contextWindow > 0 ? card.contextWindow : null,
    pricing: priced ? { input, output } : null,
    ...(priced && isFreePrice({ input, output }) ? { free: true } : {}),
    capabilities: {
      vision: card.inputs.image,
      tools: null,
      reasoning: null,
      imageOutput: null,
      fileInput: card.inputs.document,
      embedding: null,
    },
    ...thinkingReadingsOf(card.thinking),
  }
}

export function providerOptionsOf(providers: readonly ProviderCard[]): ProviderOption[] {
  return familyOrderOf(providers).flatMap((members) => {
    const name = familyNameOf(members)
    const shared = members.length > 1
    return members.map((member, index) => ({
      id: member.id,
      name: name || member.id,
      ...(shared ? { section: member.family } : {}),
      ...(shared && index > 0 ? { tag: member.name || member.id } : {}),
    }))
  })
}

export function withNewSessionDefault(prefs: ProviderPrefs, remembered: NewSessionModel | undefined): ProviderPrefs {
  if (!remembered) return prefs
  const config = prefs.configs[remembered.providerId]
  if (!config) return prefs
  const model = config.selectedModels.includes(remembered.modelId) ? remembered.modelId : config.model
  if (!model) return prefs
  return {
    defaultProvider: remembered.providerId,
    configs: { ...prefs.configs, [remembered.providerId]: { ...config, model } },
  }
}

function withShownModels(config: ProviderModelPrefs, row: ProviderOptionRow | undefined): ProviderModelPrefs {
  if (!Array.isArray(row?.models)) return config
  if (!row.ready) return { ...config, selectedModels: [], model: '' }
  const known = new Set(config.selectedModels)
  return { ...config, selectedModels: row.models.filter((id) => known.has(id)), model: row.defaultModel ?? '' }
}

export function modelsFactsOf(
  list: { providers: readonly ProviderCard[]; models: readonly ModelCard[] },
  options: readonly ProviderOptionRow[] = [],
): NextModelsFacts {
  const providers: ProviderOption[] = providerOptionsOf(list.providers)
  const catalog: Record<string, CatalogModel[]> = {}
  const configs: Record<string, ProviderModelPrefs> = {}
  for (const provider of list.providers) {
    catalog[provider.id] = []
    configs[provider.id] = { enabled: true, selectedModels: [], model: '', thinking: {}, thinkingEffort: {} }
  }
  const billings = new Map(list.providers.map((provider) => [provider.id, provider.billing]))
  for (const card of list.models) {
    const config = configs[card.providerId]
    if (!config) continue
    catalog[card.providerId].push(catalogModelOf(card, billings.get(card.providerId) ?? 'metered'))
    configs[card.providerId] = withThinkingConfigured(
      { ...config, selectedModels: [...config.selectedModels, card.id] },
      card.id,
      card.thinking.configured,
    )
  }
  for (const provider of list.providers) {
    configs[provider.id] = withShownModels(configs[provider.id]!, options.find((row) => row.providerId === provider.id))
  }
  return { providers, prefs: { defaultProvider: '', configs }, catalog }
}

export function withModelThinking(
  facts: NextModelsFacts,
  providerId: string,
  modelId: string,
  configured: ThinkingLevel | null,
): NextModelsFacts {
  const config = facts.prefs.configs[providerId]
  if (!config) return facts
  return {
    ...facts,
    prefs: { ...facts.prefs, configs: { ...facts.prefs.configs, [providerId]: withThinkingConfigured(config, modelId, configured) } },
  }
}

export function thinkingKey(sessionId: string, spaceId: string, providerId: string, modelId: string): string {
  return sessionId || `${spaceId}\u0000${providerId}\u0000${modelId}`
}

interface ThinkingWrite {
  readonly sessionId: string
  readonly spaceId: string
  readonly providerId: string
  readonly modelId: string
  readonly level: ThinkingLevel
}

const NO_PROVIDERS: readonly ProviderOption[] = []
const EMPTY_CATALOG: Readonly<Record<string, CatalogModel[]>> = {}


export class NextModelsBackend implements ModelsBackend {
  readonly #deps: NextModelsDeps
  readonly lists: QueryFamily<NextModelsFacts>
  readonly tasks: NextSessionTasks
  readonly thinkingMutation: Mutation<ThinkingWrite, ModelCard | null>
  readonly reads: ModelsReads
  #offs: Array<() => void> | undefined

  constructor(deps: NextModelsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.lists = createQueryFamily<NextModelsFacts>('models.next.list', async (ctx) => {
      const options = deps.options?.() ?? null
      const [list, rows] = await Promise.all([
        deps.models().then((api) => api.queries.list({ spaceId: ctx.key })),
        options === null ? [] : options.then((api) => api.queries.list({ spaceId: ctx.key })).then((answer) => answer.providers),
      ])
      return modelsFactsOf(list, rows)
    })
    this.tasks = deps.tasks?.() ?? new NextSessionTasks()
    this.thinkingMutation = createMutation<ThinkingWrite, ModelCard | null>('models.next.thinking', {
      key: (input) => thinkingKey(input.sessionId, input.spaceId, input.providerId, input.modelId),
      optimistic: (input) =>
        input.sessionId
          ? this.tasks.query.get(input.sessionId).patch((prev) => prev?.settings ? { ...prev, settings: { ...prev.settings, thinking: input.level } } : prev)
          : this.lists.get(input.spaceId).patch((prev) => prev && withModelThinking(prev, input.providerId, input.modelId, input.level)),
      run: async (input) => {
        if (input.sessionId) {
          await (await deps.session()).commands.configure({ sessionId: input.sessionId, set: { thinking: input.level } })
          return null
        }
        return (await deps.models()).commands.setThinking({
          providerId: input.providerId,
          modelId: input.modelId,
          level: input.level,
          spaceId: input.spaceId,
        })
      },
      settle: (card, input) => {
        if (card === null) {
          this.tasks.query.invalidate(input.sessionId)
          return
        }
        this.lists.get(input.spaceId).patch((prev) => prev && withModelThinking(prev, card.providerId, card.id, card.thinking.configured))
      },
      onError: (error) => {
        notify({
          level: 'warn',
          source: 'model.thinking',
          title: t('model.thinkingFailed'),
          body: error.message,
          detail: error.message,
        })
      },
    })
    this.reads = nextModelsReads(this)
  }

  async start(): Promise<void> {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.tasks.listen(stream)
    const invalidateSpaceOf = (payload: unknown): void => {
      const spaceId = (payload as { spaceId?: unknown } | null)?.spaceId
      if (typeof spaceId === 'string') this.lists.invalidate(spaceId)
      else this.lists.invalidate()
    }
    this.#offs = [
      stream.onSignal('settings.changed', invalidateSpaceOf),
      stream.onSignal('model-list.changed', invalidateSpaceOf),
      stream.onSignal('credentials.changed', invalidateSpaceOf),
      stream.onSignal('credentials.locked', invalidateSpaceOf),
      stream.onSignal('credentials.unlocked', invalidateSpaceOf),
      stream.onReady(({ first }) => {
        if (!first) this.lists.invalidate()
      }),
    ]
    await this.lists.get(currentSpaceId()).ensure()
  }

  async refresh(): Promise<void> {
    await this.lists.get(currentSpaceId()).refetch()
  }

  async ensureCatalog(): Promise<void> {
    await this.lists.get(currentSpaceId()).ensure()
  }

  async recheckInstalledModels(): Promise<void> {
    const lists = this.#deps.modelLists?.() ?? null
    if (lists === null) return
    await lists.then((api) => api.commands.recheck({ spaceId: currentSpaceId() })).catch(() => undefined)
  }

  async ensureVisibleCatalogs(current: ModelSelection | null): Promise<void> {
    await this.lists.get(current?.spaceId ?? currentSpaceId()).ensure()
  }

  async setSessionModel(sessionId: string, provider: string, model: string): Promise<void> {
    await (await this.#deps.session()).commands.configure({ sessionId, set: { model: { providerId: provider, modelId: model } } })
  }

  async confirmSessionModel(sessionId: string): Promise<void> {
    await this.tasks.query.get(sessionId).refetch()
  }

  async rememberDefault(provider: string, model: string): Promise<void> {
    if (!provider || !model) return
    useNewSessionModels.getState().remember(currentSpaceId(), { providerId: provider, modelId: model })
  }

  async setThinking(selection: ModelSelection, rung: ThinkingRung, sessionId: string): Promise<void> {
    if (!selection.provider || !selection.model) return
    await this.thinkingMutation.run({
      sessionId,
      spaceId: selection.spaceId ?? currentSpaceId(),
      providerId: selection.provider,
      modelId: selection.model,
      level: rung,
    })
  }

  reset(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.tasks.reset()
    this.lists.reset()
    this.thinkingMutation.reset()
  }
}

export function takenOverOf(rows: TaskDescription['settingRows'], picked: string | null): Pick<SessionModelFact, 'takenOver'> {
  const changedBy = (key: string) => rows?.find((row) => row.key === key && row.source.kind === 'extension')
  const [model, thinking] = [changedBy('model'), changedBy('thinking')]
  if (model === undefined && thinking === undefined) return {}
  return {
    takenOver: {
      ...(model === undefined ? {} : { model: { by: model.source.label, picked: model.note === null ? null : picked } }),
      ...(thinking === undefined ? {} : { thinking: { by: thinking.source.label } }),
    },
  }
}

function nextModelsReads(backend: NextModelsBackend): ModelsReads {
  const useTask = (sessionId: string): TaskDescription | undefined => {
    const data = useQuery(backend.tasks.query.get(sessionId)).data
    useEffect(() => {
      if (sessionId) void backend.tasks.query.get(sessionId).ensure()
    }, [sessionId])
    return sessionId ? data : undefined
  }

  const useFacts = (spaceId: string | undefined): NextModelsFacts | undefined => {
    const current = useCurrentSpaceId()
    const space = spaceId ?? current
    const data = useQuery(backend.lists.get(space)).data
    useEffect(() => {
      void backend.lists.get(space).ensure()
    }, [space])
    return data
  }

  return {
    useSpaceOf: (sessionId) => {
      const task = useTask(sessionId)
      const cardSpace = useSessionsSource((st) => findSession(st.sessions, sessionId)?.workspaceId)
      const current = useCurrentSpaceId()
      return task?.row.spaceId ?? cardSpace ?? current
    },
    useSessionModel: (sessionId) => {
      const task = useTask(sessionId)
      const card = useSessionsSource((st) => findSession(st.sessions, sessionId))
      return useMemo<SessionModelFact | undefined>(
        () => (task?.settings ? { provider: task.settings.providerId, model: task.settings.modelId, thinking: task.settings.thinking, ...takenOverOf(task.settingRows, card?.model ?? null) } : card),
        [task, card],
      )
    },
    useProviderOptions: (spaceId) => useFacts(spaceId)?.providers ?? NO_PROVIDERS,
    useProviderPrefs: (spaceId) => {
      const current = useCurrentSpaceId()
      const prefs = useFacts(spaceId)?.prefs
      const remembered = useNewSessionModel(spaceId ?? current)
      return useMemo(() => (prefs ? withNewSessionDefault(prefs, remembered) : EMPTY_PREFS), [prefs, remembered])
    },
    useCatalogRecord: (_providerIds, spaceId) => useFacts(spaceId)?.catalog ?? EMPTY_CATALOG,
    useThinkingSaving: (selection, sessionId) => {
      const current = useCurrentSpaceId()
      return useAsyncPending(
        backend.thinkingMutation,
        selection ? thinkingKey(sessionId, selection.spaceId ?? current, selection.provider, selection.model) : '',
      )
    },
  }
}
