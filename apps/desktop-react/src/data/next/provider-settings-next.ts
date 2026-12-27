import { createStore, type StoreApi } from 'zustand/vanilla'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { credentialsContract, type CredentialBalance, type CredentialCard, type CredentialsContract } from '@onething/contract/credentials'
import { modelListContract, type ModelListContract, type ModelListRow } from '@onething/contract/model-list'
import { modelsContract, type ModelCard, type ModelsContract, type ProviderCard } from '@onething/contract/models'
import { openaiCompatibleContract, type CompatibleEndpointCard, type OpenaiCompatibleContract } from '@onething/contract/openai-compatible'
import { providerOptionsContract, type ProviderOptionRow, type ProviderOptionsContract } from '@onething/contract/provider-options'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import { backendHas } from '../../platform/backend-capabilities'
import { IDLE_AUTH_FLOW, type AuthFlowState } from '../../providers/auth'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { hasDesktopHost, openExternal } from '../../platform/open-external'
import { createMutation, createQueryFamily, messageOf } from '../kernel'
import type { Mutation, QueryFamily } from '../kernel'
import type {
  EndpointThinkingWire,
  ProviderSettingsBackend,
  ProviderSettingsLive,
  ServiceBalance,
  ServiceCatalog,
  ServiceCredential,
  ServiceEndpointForm,
  ServiceModel,
  ServiceProvider,
  ServiceShownModels,
  ServiceThinkingLevel,
  ServiceTier,
} from '../provider-settings'
import { useNewSessionModels } from './model-defaults-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'
import type { NextStreamFeed } from './session-task-next'


export interface NextProviderSettingsDeps {
  readonly models: () => Promise<ContractClient<ModelsContract>>
  readonly credentials: () => Promise<ContractClient<CredentialsContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly endpoints: () => Promise<ContractClient<OpenaiCompatibleContract>> | null
  readonly options: () => Promise<ContractClient<ProviderOptionsContract>> | null
  readonly lists: () => Promise<ContractClient<ModelListContract>> | null
  readonly stream: () => NextStreamFeed
  readonly openPage: (url: string) => Promise<boolean>
  readonly settleRetryMs: number
}

async function openInBrowser(url: string): Promise<boolean> {
  if (!url || !hasDesktopHost()) return false
  try {
    await openExternal(url)
    return true
  } catch {
    return false
  }
}

const DEFAULT_DEPS: NextProviderSettingsDeps = {
  models: () => nextApi(modelsContract),
  credentials: () => nextApi(credentialsContract),
  settings: () => nextApi(settingsContract),
  endpoints: () => (backendHas(openaiCompatibleContract.id) ? nextApi(openaiCompatibleContract) : null),
  options: () => (backendHas(providerOptionsContract.id) ? nextApi(providerOptionsContract) : null),
  lists: () => (backendHas(modelListContract.id) ? nextApi(modelListContract) : null),
  stream: nextStream,
  openPage: openInBrowser,
  settleRetryMs: 200,
}

const TIER_SETTLE_TRIES = 5


const LEVELS: ReadonlySet<string> = new Set(['off', 'on', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

function levelOf(value: unknown): ServiceThinkingLevel | null {
  return typeof value === 'string' && LEVELS.has(value) ? (value as ServiceThinkingLevel) : null
}

export interface ServiceCatalogExtras {
  readonly endpoints: readonly CompatibleEndpointCard[] | null
  readonly options: readonly ProviderOptionRow[] | null
  readonly lists: readonly ModelListRow[] | null
}

const NO_EXTRAS: ServiceCatalogExtras = { endpoints: null, options: null, lists: null }

export function serviceProviderOf(card: ProviderCard, oauth: ReadonlySet<string>, extras: ServiceCatalogExtras = NO_EXTRAS): ServiceProvider {
  const endpoint = extras.endpoints?.find((one) => one.id === card.id)
  const option = extras.options?.find((one) => one.providerId === card.id)
  const list = extras.lists?.find((one) => one.providerId === card.id)
  return {
    id: card.id,
    name: card.name || card.id,
    family: card.family || card.id,
    kind: oauth.has(card.id) ? 'subscription' : 'apiKey',
    balance: card.balance,
    billing: card.billing,
    settings: card.settings,
    enabled: card.enabled,
    configured: option?.configured ?? null,
    listed: option?.listed ?? null,
    baseUrl: option?.baseUrl ?? null,
    custom: endpoint === undefined ? null : { baseUrl: endpoint.baseUrl, thinkingWire: endpoint.thinkingWire },
    shown: shownModelsOf(option),
    modelList: list === undefined ? null : { source: list.source, fetchedAt: list.fetchedAt, refreshing: list.refreshing, problem: list.problem, httpStatus: list.httpStatus },
  }
}

export function shownModelsOf(row: ProviderOptionRow | undefined): ServiceShownModels | null {
  return Array.isArray(row?.models) ? { models: row.models, defaultModel: row.defaultModel } : null
}

export function serviceModelOf(card: ModelCard): ServiceModel {
  const estimated = new Set(card.estimated)
  return {
    providerId: card.providerId,
    id: card.id,
    contextWindow: card.contextWindow > 0 && !estimated.has('contextWindow') ? card.contextWindow : null,
    maxOutput: card.maxOutputTokens > 0 && !estimated.has('maxOutputTokens') ? card.maxOutputTokens : null,
    price: estimated.has('price') ? null : { input: card.pricePerMillionTokens.input, output: card.pricePerMillionTokens.output },
    thinking: {
      levels: card.thinking.levels.filter((level): level is ServiceThinkingLevel => levelOf(level) !== null),
      fallback: levelOf(card.thinking.default) ?? 'off',
      configured: levelOf(card.thinking.configured),
    },
  }
}

export function serviceCatalogOf(
  list: { providers: readonly ProviderCard[]; models: readonly ModelCard[] },
  oauth: ReadonlySet<string>,
  extras: ServiceCatalogExtras = NO_EXTRAS,
): ServiceCatalog {
  return {
    providers: list.providers.map((card) => serviceProviderOf(card, oauth, extras)),
    models: list.models.map(serviceModelOf),
    customEndpoints: extras.endpoints !== null,
    toggles: extras.options !== null,
  }
}

export function serviceCredentialsOf(cards: readonly CredentialCard[]): ServiceCredential[] {
  return cards.flatMap((card) => {
    const one = serviceCredentialOf(card)
    return one ? [one] : []
  })
}

export function serviceCredentialOf(card: CredentialCard): ServiceCredential | null {
  if (card.kind === 'secret') return null
  const health = {
    ...(card.inUse === undefined ? {} : { inUse: card.inUse }),
    ...(card.failure ? { failure: { fault: card.failure.fault, at: card.failure.at } } : {}),
  }
  if (card.kind === 'apiKey') return { kind: 'apiKey', id: card.id, providerId: card.providerId, label: card.label, last4: card.last4, disabled: card.disabled, ...health }
  return { kind: 'subscription', id: card.id, providerId: card.providerId, account: card.account, needsLogin: card.needsLogin, disabled: card.disabled, ...health }
}

export function movedCredentials(list: readonly ServiceCredential[], providerId: string, credentialId: string, delta: -1 | 1): { index: number; list: ServiceCredential[] } | null {
  const siblings = list.filter((one) => one.providerId === providerId)
  const from = siblings.findIndex((one) => one.id === credentialId)
  const to = from + delta
  if (from < 0 || to < 0 || to >= siblings.length) return null
  const reordered = siblings.slice()
  ;[reordered[from], reordered[to]] = [reordered[to]!, reordered[from]!]
  let cursor = 0
  return { index: to, list: list.map((one) => (one.providerId === providerId ? reordered[cursor++]! : one)) }
}

export function serviceTiersOf(section: string, schema: Record<string, unknown>, value: Record<string, unknown>): ServiceTier[] {
  const properties = schema.properties
  if (!properties || typeof properties !== 'object') return []
  const tiers: ServiceTier[] = []
  for (const [key, raw] of Object.entries(properties as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const field = raw as { title?: unknown; description?: unknown; enum?: unknown; options?: unknown; default?: unknown }
    if (typeof field.title !== 'string' || !field.title || !Array.isArray(field.enum)) continue
    const values = field.enum.filter((one): one is string => typeof one === 'string')
    if (values.length < 2) continue
    const names = field.options && typeof field.options === 'object' ? (field.options as Record<string, unknown>) : {}
    const current = typeof value[key] === 'string' ? (value[key] as string) : typeof field.default === 'string' ? field.default : values[0]!
    tiers.push({
      section,
      key,
      title: field.title,
      note: typeof field.description === 'string' ? field.description : '',
      options: values.map((one) => ({ value: one, label: typeof names[one] === 'string' && names[one] ? (names[one] as string) : one })),
      value: current,
    })
  }
  return tiers
}

export function serviceBalanceOf(answer: CredentialBalance): ServiceBalance {
  if (answer.state === 'ok') return { state: 'ok', available: answer.available, items: answer.items.map((item) => ({ currency: item.currency, total: item.total })) }
  return { state: 'failed', failure: answer.failure, httpStatus: answer.httpStatus, message: '' }
}

interface FlowSignal {
  readonly flowId: string
  readonly spaceId: string
  readonly providerId: string
  readonly phase: string
  readonly error: string | null
}

function flowSignalOf(payload: unknown): FlowSignal | null {
  if (!payload || typeof payload !== 'object') return null
  const raw = payload as Record<string, unknown>
  if (typeof raw.flowId !== 'string' || typeof raw.providerId !== 'string' || typeof raw.phase !== 'string' || typeof raw.spaceId !== 'string') return null
  return { flowId: raw.flowId, spaceId: raw.spaceId, providerId: raw.providerId, phase: raw.phase, error: typeof raw.error === 'string' ? raw.error : null }
}

function spaceOf(payload: unknown): string | null {
  const spaceId = (payload as { spaceId?: unknown } | null)?.spaceId
  return typeof spaceId === 'string' ? spaceId : null
}

type KeyWrite =
  | { readonly kind: 'add'; readonly spaceId: string; readonly providerId: string; readonly secret: string; readonly label: string }
  | { readonly kind: 'remove'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly pool: boolean }
  | { readonly kind: 'disable'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly disabled: boolean }
  | { readonly kind: 'logout'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string }
  | { readonly kind: 'update'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly secret?: string; readonly label?: string }
  | { readonly kind: 'move'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly index: number; readonly order: readonly ServiceCredential[] }

interface ThinkingWrite {
  readonly spaceId: string
  readonly providerId: string
  readonly modelId: string
  readonly level: ServiceThinkingLevel | null
}

interface TierWrite {
  readonly spaceId: string
  readonly tier: ServiceTier
  readonly value: string
}

interface FamilyWriteOf<Kind extends string> {
  readonly kind: Kind
  readonly spaceId: string
  readonly familyId: string
  readonly providerIds: readonly string[]
  readonly enabled: boolean
}

type FamilyWrite = FamilyWriteOf<'enabled'> | FamilyWriteOf<'unlist'>

type ProviderWrite =
  | FamilyWrite
  | { readonly kind: 'refresh'; readonly spaceId: string; readonly providerId: string }
  | { readonly kind: 'address'; readonly spaceId: string; readonly providerId: string; readonly baseUrl: string | null }
  | { readonly kind: 'endpoint-add'; readonly spaceId: string; readonly form: ServiceEndpointForm }
  | { readonly kind: 'endpoint-update'; readonly spaceId: string; readonly providerId: string; readonly name: string; readonly baseUrl: string; readonly thinkingWire?: EndpointThinkingWire }
  | { readonly kind: 'endpoint-remove'; readonly spaceId: string; readonly providerId: string }

interface ShownWrite {
  readonly kind: 'shown' | 'hidden' | 'default'
  readonly spaceId: string
  readonly providerId: string
  readonly modelId: string
}

const ADDRESS_INVALID = 'invalid'

function required<T>(client: Promise<T> | null, what: string): Promise<T> {
  if (client === null) throw new Error(`这台后端没有开「${what}」`)
  return client
}

function codeOf(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : null
}

function withEnabled(catalog: ServiceCatalog | undefined, providerIds: readonly string[], enabled: boolean): ServiceCatalog | undefined {
  if (!catalog) return catalog
  const ids = new Set(providerIds)
  return { ...catalog, providers: catalog.providers.map((one) => (ids.has(one.id) ? { ...one, enabled } : one)) }
}

function withListed(catalog: ServiceCatalog | undefined, providerIds: readonly string[], listed: boolean): ServiceCatalog | undefined {
  if (!catalog) return catalog
  const ids = new Set(providerIds)
  return { ...catalog, providers: catalog.providers.map((one) => (ids.has(one.id) ? { ...one, listed } : one)) }
}

function withFamilyWrite(catalog: ServiceCatalog | undefined, write: FamilyWrite): ServiceCatalog | undefined {
  return withListed(withEnabled(catalog, write.providerIds, write.enabled), write.providerIds, write.kind === 'enabled')
}

function withShown(catalog: ServiceCatalog, write: ShownWrite): ServiceCatalog {
  return {
    ...catalog,
    providers: catalog.providers.map((one) => {
      if (one.id !== write.providerId || one.shown === null) return one
      const others = one.shown.models.filter((id) => id !== write.modelId)
      const models = write.kind === 'hidden' ? others : one.shown.models.includes(write.modelId) ? one.shown.models : [...others, write.modelId]
      const kept = one.shown.defaultModel === write.modelId && write.kind === 'hidden' ? (others[0] ?? null) : one.shown.defaultModel
      return { ...one, shown: { models, defaultModel: write.kind === 'default' ? write.modelId : kept } }
    }),
  }
}

const EMPTY_LIVE: ProviderSettingsLive = { flows: {}, balances: {}, poolErrors: {} }


export class NextProviderSettings implements ProviderSettingsBackend {
  readonly #deps: NextProviderSettingsDeps
  readonly catalog: QueryFamily<ServiceCatalog>
  readonly credentials: QueryFamily<readonly ServiceCredential[]>
  readonly tiers: QueryFamily<readonly ServiceTier[]>
  readonly live: StoreApi<ProviderSettingsLive> = createStore<ProviderSettingsLive>(() => EMPTY_LIVE)
  readonly keyWrites: Mutation<KeyWrite, unknown>
  readonly thinkingWrites: Mutation<ThinkingWrite, unknown>
  readonly tierWrites: Mutation<TierWrite, unknown>
  readonly providerWrites: Mutation<ProviderWrite, unknown>
  readonly shownWrites: Mutation<ShownWrite, ProviderOptionRow>
  readonly #shownInFlight = new Set<ShownWrite>()
  readonly #familyInFlight = new Set<FamilyWrite>()
  #offs: Array<() => void> | undefined

  constructor(deps: NextProviderSettingsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.catalog = createQueryFamily<ServiceCatalog>('providers.next.catalog', async (ctx) => {
      const spaceId = ctx.key
      const [endpoints, options, lists] = [deps.endpoints(), deps.options(), deps.lists()]
      const [list, oauth, custom, rows, sources] = await Promise.all([
        (await deps.models()).queries.list({ spaceId, includeDisabled: true }),
        (await deps.credentials()).queries.oauthProviders({}),
        endpoints === null ? null : endpoints.then((api) => api.queries.endpoints({ spaceId })).then((answer) => answer.endpoints),
        options === null ? null : options.then((api) => api.queries.list({ spaceId })).then((answer) => answer.providers),
        lists === null ? null : lists.then((api) => api.queries.status({ spaceId })).then((answer) => answer.providers),
      ])
      const read = serviceCatalogOf(list, new Set(oauth), { endpoints: custom, options: rows, lists: sources })
      const shown = [...this.#shownInFlight].filter((write) => write.spaceId === spaceId).reduce(withShown, read)
      return [...this.#familyInFlight].filter((write) => write.spaceId === spaceId).reduce<ServiceCatalog>((catalog, write) => withFamilyWrite(catalog, write) ?? catalog, shown)
    })
    this.credentials = createQueryFamily<readonly ServiceCredential[]>('providers.next.credentials', async (ctx) =>
      serviceCredentialsOf(await (await deps.credentials()).queries.list({ spaceId: ctx.key })),
    )
    this.tiers = createQueryFamily<readonly ServiceTier[]>('providers.next.tiers', async (ctx) => {
      const [spaceId, section] = ctx.key.split('\u0000')
      const answer = await (await deps.settings()).queries.get({ id: section!, spaceId: spaceId! })
      return serviceTiersOf(section!, answer.schema, answer.value)
    })

    this.keyWrites = createMutation<KeyWrite, unknown>('providers.next.keys', {
      key: (input) => (input.kind === 'add' || input.kind === 'update' || input.kind === 'move' || (input.kind === 'remove' && input.pool) ? this.poolKey(input.providerId) : this.rowKey(input.credentialId)),
      run: async (input) => {
        this.#setPoolError(input.providerId, undefined)
        try {
          if (input.kind === 'remove' || input.kind === 'logout') await this.#keepListed(input.spaceId, input.providerId)
          const api = await deps.credentials()
          if (input.kind === 'add') return await api.commands.add({ providerId: input.providerId, secret: input.secret, ...(input.label.trim() ? { label: input.label.trim() } : {}), spaceId: input.spaceId })
          if (input.kind === 'remove') return await api.commands.remove({ id: input.credentialId, spaceId: input.spaceId })
          if (input.kind === 'disable') return await api.commands.setDisabled({ id: input.credentialId, disabled: input.disabled, spaceId: input.spaceId })
          if (input.kind === 'update') {
            const patch = { ...(input.secret === undefined ? {} : { secret: input.secret }), ...(input.label === undefined ? {} : { label: input.label }) }
            return await api.commands.update({ id: input.credentialId, ...patch, spaceId: input.spaceId })
          }
          if (input.kind === 'move') return await api.commands.move({ id: input.credentialId, index: input.index, spaceId: input.spaceId })
          return await api.commands.logout({ id: input.credentialId, spaceId: input.spaceId })
        } catch (error) {
          this.#setPoolError(input.providerId, messageOf(error))
          throw error
        }
      },
      optimistic: (input) => {
        const credentials = this.credentials.get(input.spaceId)
        if (input.kind === 'disable') return credentials.patch((prev) => prev?.map((one) => (one.id === input.credentialId ? { ...one, disabled: input.disabled } : one)))
        if (input.kind === 'move') return credentials.patch(() => input.order)
        if (input.kind === 'update' && input.secret === undefined && input.label !== undefined) {
          const label = input.label.trim() || null
          return credentials.patch((prev) => prev?.map((one) => (one.id === input.credentialId && one.kind === 'apiKey' ? { ...one, label } : one)))
        }
      },
      settle: (result, input) => {
        const credentials = this.credentials.get(input.spaceId)
        const card = input.kind === 'update' && result && typeof result === 'object' ? serviceCredentialOf(result as CredentialCard) : null
        if (card) credentials.patch((prev) => prev?.map((one) => (one.id === card.id ? card : one)))
        void credentials.refetch()
      },
    })

    this.thinkingWrites = createMutation<ThinkingWrite, unknown>('providers.next.thinking', {
      key: (input) => this.modelKey(input.providerId, input.modelId),
      optimistic: (input) =>
        this.catalog.get(input.spaceId).patch((prev) =>
          prev && {
            ...prev,
            models: prev.models.map((model) =>
              model.providerId === input.providerId && model.id === input.modelId ? { ...model, thinking: { ...model.thinking, configured: input.level } } : model,
            ),
          },
        ),
      run: async (input) => (await deps.models()).commands.setThinking({ providerId: input.providerId, modelId: input.modelId, level: input.level, spaceId: input.spaceId }),
      settle: (card, input) => {
        const configured = levelOf((card as ModelCard).thinking.configured)
        this.catalog.get(input.spaceId).patch((prev) =>
          prev && {
            ...prev,
            models: prev.models.map((model) =>
              model.providerId === input.providerId && model.id === input.modelId ? { ...model, thinking: { ...model.thinking, configured } } : model,
            ),
          },
        )
      },
    })

    this.tierWrites = createMutation<TierWrite, unknown>('providers.next.tier', {
      key: (input) => input.tier.section,
      optimistic: (input) =>
        this.tiers.get(this.tierKey(input.spaceId, input.tier.section)).patch((prev) =>
          prev?.map((tier) => (tier.key === input.tier.key ? { ...tier, value: input.value } : tier)),
        ),
      run: async (input) => (await deps.settings()).commands.patch({ id: input.tier.section, patch: { [input.tier.key]: input.value }, spaceId: input.spaceId }),
      settle: (_result, input) => {
        void this.#refetchCatalogUntilChanged(input.spaceId)
      },
    })

    this.providerWrites = createMutation<ProviderWrite, unknown>('providers.next.provider', {
      key: (input) => {
        if (input.kind === 'refresh') return this.providerKey('list', input.providerId)
        if (input.kind === 'address') return this.providerKey('address', input.providerId)
        if (input.kind === 'enabled' || input.kind === 'unlist') return this.familyKey(input.familyId)
        if (input.kind === 'endpoint-add') return 'endpoint:new'
        return this.providerKey('endpoint', input.providerId)
      },
      optimistic: (input) => {
        if (input.kind !== 'enabled' && input.kind !== 'unlist') return
        return this.catalog.get(input.spaceId).patch((prev) => withFamilyWrite(prev, input))
      },
      run: (input) => this.#writeProvider(input),
      settle: (_result, input) => {
        void this.catalog.get(input.spaceId).refetch()
        if (input.kind === 'endpoint-add' || input.kind === 'endpoint-remove') void this.credentials.get(input.spaceId).refetch()
      },
    })

    this.shownWrites = createMutation<ShownWrite, ProviderOptionRow>('providers.next.shown', {
      key: (input) => this.modelKey(input.providerId, input.modelId),
      optimistic: (input) => {
        this.catalog.get(input.spaceId).patch((prev) => prev && withShown(prev, input))
      },
      run: (input) => this.#writeShown(input),
      settle: (row, input) => {
        this.#followNewSessions(input, row.defaultModel)
        void this.catalog.get(input.spaceId).refetch()
      },
      onError: (error, input) => {
        void this.catalog.get(input.spaceId).refetch()
        notify({ level: 'warn', source: 'providers.models', title: t('modelServices.shownFailed'), body: error.message, detail: error.message })
      },
    })
  }

  async #writeFamily(input: FamilyWrite): Promise<true> {
    this.#familyInFlight.add(input)
    try {
      const { commands } = await required(this.#deps.options(), '服务商选项')
      for (const providerId of input.providerIds) {
        if (input.kind === 'enabled') await commands.setEnabled({ providerId, enabled: input.enabled, spaceId: input.spaceId })
        else await commands.setListed({ providerId, listed: false, spaceId: input.spaceId })
      }
      return true
    } finally {
      this.#familyInFlight.delete(input)
    }
  }

  async #writeShown(input: ShownWrite): Promise<ProviderOptionRow> {
    this.#shownInFlight.add(input)
    try {
      const { commands } = await required(this.#deps.options(), '服务商选项')
      const target = { providerId: input.providerId, modelId: input.modelId, spaceId: input.spaceId }
      return input.kind === 'default' ? await commands.setDefaultModel(target) : await commands.setModelShown({ ...target, shown: input.kind === 'shown' })
    } finally {
      this.#shownInFlight.delete(input)
    }
  }

  #followNewSessions(input: ShownWrite, defaultModel: string | null): void {
    if (defaultModel === null) return
    const { bySpace, remember } = useNewSessionModels.getState()
    const chosen = bySpace[input.spaceId]
    const follows = input.kind === 'default'
      ? chosen === undefined || chosen.providerId === input.providerId
      : input.kind === 'hidden' && chosen?.providerId === input.providerId && chosen.modelId === input.modelId
    if (follows) remember(input.spaceId, { providerId: input.providerId, modelId: defaultModel })
  }

  providerKey(kind: 'list' | 'address' | 'endpoint', providerId: string): string {
    return `${kind}:${providerId}`
  }

  familyKey(familyId: string): string {
    return `family:${familyId}`
  }

  tierKey(spaceId: string, section: string): string {
    return `${spaceId}\u0000${section}`
  }

  poolKey(providerId: string): string {
    return `pool:${providerId}`
  }

  rowKey(credentialId: string): string {
    return `row:${credentialId}`
  }

  modelKey(providerId: string, modelId: string): string {
    return `${providerId}\u0000${modelId}`
  }

  start(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    const credentialsOf = (payload: unknown): void => {
      const spaceId = spaceOf(payload)
      if (spaceId) {
        this.credentials.invalidate(spaceId)
        this.catalog.invalidate(spaceId)
      } else {
        this.credentials.invalidate()
        this.catalog.invalidate()
      }
    }
    this.#offs = [
      stream.onSignal('settings.changed', (payload) => {
        const spaceId = spaceOf(payload)
        const id = (payload as { id?: unknown } | null)?.id
        if (spaceId) this.catalog.invalidate(spaceId)
        else this.catalog.invalidate()
        if (typeof id === 'string') {
          for (const key of this.tiers.keys()) {
            const [space, section] = key.split('\u0000')
            if (section === id && (spaceId === null || space === spaceId)) this.tiers.invalidate(key)
          }
        }
      }),
      stream.onSignal('model-list.changed', (payload) => {
        const spaceId = spaceOf(payload)
        if (spaceId) this.catalog.invalidate(spaceId)
        else this.catalog.invalidate()
      }),
      stream.onSignal('credentials.locked', credentialsOf),
      stream.onSignal('credentials.unlocked', credentialsOf),
      stream.onSignal('credentials.loginRequired', credentialsOf),
      stream.onSignal('credentials.changed', credentialsOf),
      stream.onSignal('credentials.login', (payload) => this.#onFlowSignal(payload)),
      stream.onReady(({ first }) => {
        if (first) return
        this.catalog.invalidate()
        this.credentials.invalidate()
        this.tiers.invalidate()
      }),
    ]
  }

  async addKey(spaceId: string, providerId: string, secret: string, label: string): Promise<void> {
    const trimmed = secret.trim()
    if (!trimmed) return
    await this.keyWrites.run({ kind: 'add', spaceId, providerId, secret: trimmed, label })
  }

  async removeCredential(spaceId: string, providerId: string, credentialId: string): Promise<void> {
    const pool = this.credentials.get(spaceId).get().data?.some((one) => one.id === credentialId && one.kind === 'apiKey') ?? false
    await this.keyWrites.run({ kind: 'remove', spaceId, providerId, credentialId, pool })
  }

  async setDisabled(spaceId: string, providerId: string, credentialId: string, disabled: boolean): Promise<void> {
    await this.keyWrites.run({ kind: 'disable', spaceId, providerId, credentialId, disabled })
  }

  async updateKey(spaceId: string, providerId: string, credentialId: string, patch: { readonly secret?: string; readonly label?: string }): Promise<void> {
    const secret = patch.secret?.trim()
    if (secret !== undefined && !secret) return
    await this.keyWrites.run({ kind: 'update', spaceId, providerId, credentialId, ...(secret === undefined ? {} : { secret }), ...(patch.label === undefined ? {} : { label: patch.label }) })
  }

  async moveKey(spaceId: string, providerId: string, credentialId: string, delta: -1 | 1): Promise<void> {
    const moved = movedCredentials(this.credentials.get(spaceId).get().data ?? [], providerId, credentialId, delta)
    if (!moved) return
    await this.keyWrites.run({ kind: 'move', spaceId, providerId, credentialId, index: moved.index, order: moved.list })
  }

  async logout(spaceId: string, providerId: string, credentialId: string): Promise<void> {
    await this.keyWrites.run({ kind: 'logout', spaceId, providerId, credentialId })
  }

  async checkBalance(spaceId: string, credentialId: string): Promise<void> {
    if (this.live.getState().balances[credentialId]?.state === 'checking') return
    this.#setBalance(credentialId, { state: 'checking' })
    try {
      const answer = await (await this.#deps.credentials()).queries.balance({ credentialId, spaceId })
      this.#setBalance(credentialId, serviceBalanceOf(answer))
    } catch (error) {
      this.#setBalance(credentialId, { state: 'failed', failure: 'other', httpStatus: null, message: messageOf(error) })
    }
  }

  async signIn(spaceId: string, providerId: string, credentialId?: string): Promise<void> {
    const current = this.live.getState().flows[providerId]
    if (current?.busy) return
    const target = { spaceId, ...(credentialId ? { entryId: credentialId } : {}) }
    this.#setFlow(providerId, { ...IDLE_AUTH_FLOW, kind: 'browser', busy: true, callbackPaste: true, target, browser: { authUrl: '' } })
    try {
      const started = await (await this.#deps.credentials()).commands.login({ providerId, ...(credentialId ? { credentialId } : {}), spaceId })
      this.#setFlow(providerId, { ...IDLE_AUTH_FLOW, kind: 'browser', flowId: started.flowId, callbackPaste: true, target, browser: { authUrl: started.url } })
      const opened = await this.#deps.openPage(started.url)
      this.#patchFlow(providerId, started.flowId, { opened })
    } catch (error) {
      this.#setFlow(providerId, { ...IDLE_AUTH_FLOW, error: messageOf(error) })
    }
  }

  setSignInText(providerId: string, text: string): void {
    const flow = this.live.getState().flows[providerId]
    if (!flow?.flowId) return
    this.#patchFlow(providerId, flow.flowId, { code: text, error: undefined })
  }

  async submitSignInText(providerId: string): Promise<void> {
    const flow = this.live.getState().flows[providerId]
    const callbackUrl = flow?.code.trim() ?? ''
    if (!flow?.flowId || flow.busy || flow.ended || !callbackUrl) return
    const flowId = flow.flowId
    this.#patchFlow(providerId, flowId, { busy: true, error: undefined })
    try {
      await (await this.#deps.credentials()).commands.loginComplete({ flowId, callbackUrl })
      this.#finishFlow(providerId, flowId, flow.target?.spaceId)
    } catch (error) {
      this.#patchFlow(providerId, flowId, { busy: false, error: messageOf(error) })
    }
  }

  async cancelSignIn(providerId: string): Promise<void> {
    const flow = this.live.getState().flows[providerId]
    this.#setFlow(providerId, undefined)
    if (!flow?.flowId || flow.ended) return
    try {
      await (await this.#deps.credentials()).commands.loginCancel({ flowId: flow.flowId })
    } catch {
    }
  }

  async openSignInPage(providerId: string): Promise<void> {
    const flow = this.live.getState().flows[providerId]
    const url = flow?.browser?.authUrl ?? ''
    if (!url || !flow?.flowId) return
    try {
      await openExternal(url)
      this.#patchFlow(providerId, flow.flowId, { opened: true })
    } catch {
    }
  }

  async setThinking(spaceId: string, providerId: string, modelId: string, level: ServiceThinkingLevel | null): Promise<void> {
    await this.thinkingWrites.run({ spaceId, providerId, modelId, level })
  }

  async setTier(spaceId: string, tier: ServiceTier, value: string): Promise<void> {
    if (tier.value === value) return
    await this.tierWrites.run({ spaceId, tier, value })
  }

  async refreshModels(spaceId: string, providerId: string): Promise<void> {
    await this.providerWrites.run({ kind: 'refresh', spaceId, providerId })
  }

  async recheckModels(spaceId: string, providerId: string): Promise<void> {
    const lists = this.#deps.lists()
    if (lists === null) return
    await lists.then((api) => api.commands.recheck({ providerId, spaceId })).catch(() => undefined)
  }

  async setBaseUrl(spaceId: string, providerId: string, baseUrl: string): Promise<'saved' | 'invalid' | 'failed'> {
    const trimmed = baseUrl.trim()
    const result = await this.providerWrites.run({ kind: 'address', spaceId, providerId, baseUrl: trimmed || null })
    if (result === undefined) return 'failed'
    return result === ADDRESS_INVALID ? 'invalid' : 'saved'
  }

  async setFamilyEnabled(spaceId: string, familyId: string, providerIds: readonly string[], enabled: boolean): Promise<void> {
    if (providerIds.length === 0) return
    await this.providerWrites.run({ kind: 'enabled', spaceId, familyId, providerIds, enabled })
  }

  async removeFamily(spaceId: string, familyId: string, providerIds: readonly string[]): Promise<void> {
    if (providerIds.length === 0) return
    await this.providerWrites.run({ kind: 'unlist', spaceId, familyId, providerIds, enabled: false })
  }

  async #keepListed(spaceId: string, providerId: string): Promise<void> {
    const provider = this.catalog.get(spaceId).get().data?.providers.find((one) => one.id === providerId)
    if (!provider || provider.custom !== null || provider.listed !== null) return
    const options = await this.#deps.options()
    if (!options) return
    await options.commands.setListed({ providerId, listed: true, spaceId })
    this.catalog.get(spaceId).patch((prev) => withListed(prev, [providerId], true))
  }

  async addEndpoint(spaceId: string, form: ServiceEndpointForm): Promise<string | null> {
    const result = await this.providerWrites.run({ kind: 'endpoint-add', spaceId, form })
    return typeof result === 'string' ? result : null
  }

  async updateEndpoint(spaceId: string, providerId: string, form: Pick<ServiceEndpointForm, 'name' | 'baseUrl'> & Partial<Pick<ServiceEndpointForm, 'thinkingWire'>>): Promise<boolean> {
    return (await this.providerWrites.run({
      kind: 'endpoint-update', spaceId, providerId, name: form.name.trim(), baseUrl: form.baseUrl.trim(),
      ...(form.thinkingWire === undefined ? {} : { thinkingWire: form.thinkingWire }),
    })) !== undefined
  }

  async removeEndpoint(spaceId: string, providerId: string): Promise<void> {
    await this.providerWrites.run({ kind: 'endpoint-remove', spaceId, providerId })
  }

  async setModelShown(spaceId: string, providerId: string, modelId: string, shown: boolean): Promise<void> {
    await this.shownWrites.run({ kind: shown ? 'shown' : 'hidden', spaceId, providerId, modelId })
  }

  async setDefaultModel(spaceId: string, providerId: string, modelId: string): Promise<void> {
    await this.shownWrites.run({ kind: 'default', spaceId, providerId, modelId })
  }

  dispose(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.catalog.reset()
    this.credentials.reset()
    this.tiers.reset()
    this.keyWrites.reset()
    this.thinkingWrites.reset()
    this.tierWrites.reset()
    this.providerWrites.reset()
    this.shownWrites.reset()
    this.#shownInFlight.clear()
    this.#familyInFlight.clear()
    this.live.setState(EMPTY_LIVE, true)
  }


  async #writeProvider(input: ProviderWrite): Promise<unknown> {
    if (input.kind === 'refresh') return (await required(this.#deps.lists(), '型号表现拉')).commands.refresh({ providerId: input.providerId, spaceId: input.spaceId })
    if (input.kind === 'address') {
      try {
        return await (await required(this.#deps.options(), '服务商选项')).commands.setBaseUrl({ providerId: input.providerId, baseUrl: input.baseUrl, spaceId: input.spaceId })
      } catch (error) {
        if (codeOf(error) === 'BASE_URL_INVALID') return ADDRESS_INVALID
        throw error
      }
    }
    if (input.kind === 'enabled' || input.kind === 'unlist') return this.#writeFamily(input)
    const api = await required(this.#deps.endpoints(), '自定义端点')
    if (input.kind === 'endpoint-add') {
      const card = await api.commands.add({ name: input.form.name.trim(), baseUrl: input.form.baseUrl.trim(), thinkingWire: input.form.thinkingWire, spaceId: input.spaceId })
      const secret = input.form.apiKey.trim()
      if (secret) await (await this.#deps.credentials()).commands.add({ providerId: card.id, secret, spaceId: input.spaceId })
      return card.id
    }
    if (input.kind === 'endpoint-update') {
      return api.commands.update({ id: input.providerId, name: input.name, baseUrl: input.baseUrl, ...(input.thinkingWire === undefined ? {} : { thinkingWire: input.thinkingWire }), spaceId: input.spaceId })
    }
    const credentials = await this.#deps.credentials()
    const keys = (await credentials.queries.list({ spaceId: input.spaceId })).filter((card) => card.kind !== 'secret' && card.providerId === input.providerId)
    for (const key of keys) await credentials.commands.remove({ id: key.id, spaceId: input.spaceId })
    return api.commands.remove({ id: input.providerId, spaceId: input.spaceId })
  }

  #setPoolError(providerId: string, message: string | undefined): void {
    this.live.setState((state) => {
      if (state.poolErrors[providerId] === message) return state
      const poolErrors = { ...state.poolErrors }
      if (message === undefined) delete poolErrors[providerId]
      else poolErrors[providerId] = message
      return { poolErrors }
    })
  }

  #setBalance(credentialId: string, balance: ServiceBalance): void {
    this.live.setState((state) => ({ balances: { ...state.balances, [credentialId]: balance } }))
  }

  #setFlow(providerId: string, flow: AuthFlowState | undefined): void {
    this.live.setState((state) => {
      const flows = { ...state.flows }
      if (flow === undefined) delete flows[providerId]
      else flows[providerId] = flow
      return { flows }
    })
  }

  #patchFlow(providerId: string, flowId: string, patch: Partial<AuthFlowState>): void {
    const flow = this.live.getState().flows[providerId]
    if (!flow || flow.flowId !== flowId) return
    this.#setFlow(providerId, { ...flow, ...patch })
  }

  #finishFlow(providerId: string, flowId: string, spaceId: string | undefined): void {
    const flow = this.live.getState().flows[providerId]
    if (flow?.flowId === flowId) this.#setFlow(providerId, undefined)
    if (spaceId) void this.credentials.get(spaceId).refetch()
    else this.credentials.invalidate()
  }

  #onFlowSignal(payload: unknown): void {
    const signal = flowSignalOf(payload)
    if (!signal) return
    const flow = this.live.getState().flows[signal.providerId]
    if (!flow || flow.flowId !== signal.flowId) {
      if (signal.phase === 'completed') this.credentials.invalidate(signal.spaceId)
      return
    }
    if (signal.phase === 'completed') this.#finishFlow(signal.providerId, signal.flowId, signal.spaceId)
    else if (signal.phase === 'cancelled') this.#setFlow(signal.providerId, undefined)
    else if (signal.phase === 'failed') this.#patchFlow(signal.providerId, signal.flowId, { ended: 'failed', busy: false, ...(signal.error ? { error: signal.error } : {}) })
    else if (signal.phase === 'expired') this.#patchFlow(signal.providerId, signal.flowId, { ended: 'expired', busy: false })
  }

  async #refetchCatalogUntilChanged(spaceId: string): Promise<void> {
    const query = this.catalog.get(spaceId)
    const before = JSON.stringify(query.get().data?.models.map((model) => `${model.providerId}/${model.id}`) ?? [])
    for (let attempt = 0; attempt < TIER_SETTLE_TRIES; attempt++) {
      await query.refetch()
      const now = JSON.stringify(query.get().data?.models.map((model) => `${model.providerId}/${model.id}`) ?? [])
      if (now !== before) return
      await new Promise((resolve) => setTimeout(resolve, this.#deps.settleRetryMs))
    }
  }
}
