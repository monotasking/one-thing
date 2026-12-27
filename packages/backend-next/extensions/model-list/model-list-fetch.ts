import { z } from 'zod'
import type { ModelListProblem, ModelListRow } from '@onething/contract/model-list'
import { ProviderHttpError, type ExtensionApi, type ExtensionStorageSpace, type ListedModel, type Provider } from '@onething/backend-next/extension'
import { adoptListed, type ReferenceLookup } from './model-list-merge.js'
import { listedModelSchema } from './model-list-shapes.js'

export const MODEL_LIST_TIMEOUT_MS = 20_000
export const MODEL_LIST_FILE = 'model-lists.json'
export const MODEL_LIST_FILE_VERSION = 4
export const MODEL_LIST_MAX_AGE_MS = 24 * 60 * 60 * 1000

type ModelListStatus = Omit<ModelListRow, 'providerId'>

export interface ModelListFetcherOptions {
  readonly fetchOnRegister: boolean
  readonly enabled: (spaceId: string, providerId: string) => boolean
  readonly changed: (spaceId: string, providerId: string) => void
  readonly now: () => number
  readonly log: ExtensionApi['log']
  readonly reference?: (provider: Provider) => ReferenceLookup | undefined
}

const cachedListSchema = z.object({ key: z.string(), fetchedAt: z.number(), models: z.array(listedModelSchema) })

const fileSchema = z.object({ version: z.literal(MODEL_LIST_FILE_VERSION), lists: z.record(z.string(), cachedListSchema) })

interface CachedList {
  readonly key: string
  readonly fetchedAt: number
  readonly models: readonly ListedModel[]
}

interface Slot {
  provider: Provider | null
  status: ModelListStatus
  fetching: Promise<void> | null
}

interface SpaceLists {
  readonly storage: ExtensionStorageSpace
  readonly cached: Map<string, CachedList>
  readonly slots: Map<string, Slot>
  saving: Promise<void>
}

const CATALOG_ONLY: ModelListStatus = { source: 'catalog', fetchedAt: null, refreshing: false, problem: null, httpStatus: null }

export class ModelListFetcher {
  private readonly spaces = new Map<string, SpaceLists>()
  private readonly waiting = new Map<string, Map<string, Provider>>()
  private readonly closing = new AbortController()

  constructor(private readonly options: ModelListFetcherOptions) {}

  async openSpace(spaceId: string, storage: ExtensionStorageSpace): Promise<void> {
    const lists: SpaceLists = { storage, cached: new Map(), slots: new Map(), saving: Promise.resolve() }
    const raw = await storage.readJson<unknown>('derived', MODEL_LIST_FILE).catch((err: unknown) => {
      this.options.log.warn('model lists unreadable, starting from the catalogs', { spaceId, err })
      return null
    })
    const parsed = raw === null ? null : fileSchema.safeParse(raw)
    if (parsed !== null && !parsed.success) this.options.log.warn('model lists file has another shape, starting from the catalogs', { spaceId })
    if (parsed?.success === true) for (const [providerId, list] of Object.entries(parsed.data.lists)) lists.cached.set(providerId, list)
    this.spaces.set(spaceId, lists)
    for (const provider of this.waiting.get(spaceId)?.values() ?? []) this.attach(spaceId, provider)
    this.waiting.delete(spaceId)
  }

  closeSpace(spaceId: string): void {
    this.spaces.delete(spaceId)
    this.waiting.delete(spaceId)
  }

  attach(spaceId: string, provider: Provider): void {
    const lists = this.spaces.get(spaceId)
    if (lists === undefined) {
      const waiting = this.waiting.get(spaceId) ?? new Map<string, Provider>()
      waiting.set(provider.id, provider)
      this.waiting.set(spaceId, waiting)
      return
    }
    const slot = slotOf(lists, provider.id)
    slot.provider = provider
    const cached = lists.cached.get(provider.id)
    if (adoptListed(provider, cached?.key === provider.listingKey() ? cached.models : null, this.referenceOf(provider))) {
      slot.status = { ...CATALOG_ONLY, source: 'vendor', fetchedAt: cached?.fetchedAt ?? null }
      if (provider.modelsInstalledByUser) void this.recheck(spaceId, provider.id)
      else if (this.expired(spaceId, provider.id, slot)) void this.refresh(spaceId, provider.id)
      return
    }
    slot.status = provider.keyMissing() ? { ...CATALOG_ONLY, problem: 'no-credentials' } : CATALOG_ONLY
    if (this.options.fetchOnRegister && this.options.enabled(spaceId, provider.id)) void this.refresh(spaceId, provider.id)
  }

  signedIn(spaceId: string, providerId: string): void {
    if (this.options.fetchOnRegister && this.options.enabled(spaceId, providerId)) void this.refresh(spaceId, providerId)
  }

  refreshExpired(): void {
    for (const [spaceId, lists] of this.spaces) {
      for (const [providerId, slot] of lists.slots) if (this.expired(spaceId, providerId, slot)) void this.refresh(spaceId, providerId)
    }
  }

  private expired(spaceId: string, providerId: string, slot: Slot): boolean {
    const { source, fetchedAt } = slot.status
    return this.options.fetchOnRegister && source === 'vendor' && fetchedAt !== null
      && this.options.now() - fetchedAt > MODEL_LIST_MAX_AGE_MS && this.options.enabled(spaceId, providerId)
  }

  optionsChanged(spaceId: string | null): void {
    if (!this.options.fetchOnRegister) return
    for (const [id, lists] of this.spaces) {
      if (spaceId !== null && spaceId !== id) continue
      for (const [providerId, slot] of lists.slots) {
        const provider = slot.provider
        if (provider === null || slot.fetching !== null || !this.options.enabled(id, providerId)) continue
        if (lists.cached.get(providerId)?.key !== provider.listingKey()) void this.refresh(id, providerId)
      }
    }
  }

  remerge(): void {
    for (const [spaceId, lists] of this.spaces) {
      for (const [providerId, slot] of lists.slots) {
        const provider = slot.provider
        if (provider === null) continue
        const cached = lists.cached.get(providerId)
        adoptListed(provider, slot.status.source === 'vendor' && cached?.key === provider.listingKey() ? cached.models : null, this.referenceOf(provider))
        this.options.changed(spaceId, providerId)
      }
    }
  }

  status(spaceId: string, providerId: string): ModelListStatus {
    return this.spaces.get(spaceId)?.slots.get(providerId)?.status ?? CATALOG_ONLY
  }

  async recheck(spaceId: string, providerId?: string): Promise<void> {
    if (!this.options.fetchOnRegister) return
    const slots = [...(this.spaces.get(spaceId)?.slots ?? [])]
    await Promise.all(slots
      .filter(([id, slot]) => (providerId === undefined || id === providerId) && slot.provider?.modelsInstalledByUser === true && this.options.enabled(spaceId, id))
      .map(async ([id, slot]) => {
        await slot.fetching
        await this.refresh(spaceId, id, 'quietly')
      }))
  }

  refresh(spaceId: string, providerId: string, how: 'visibly' | 'quietly' = 'visibly'): Promise<void> {
    const lists = this.spaces.get(spaceId)
    const slot = lists?.slots.get(providerId)
    const provider = slot?.provider ?? null
    if (lists === undefined || slot === undefined || provider === null) return Promise.resolve()
    if (slot.fetching !== null) return slot.fetching
    if (provider.keyMissing()) {
      this.settle(spaceId, provider, { ...slot.status, refreshing: false, problem: 'no-credentials', httpStatus: null })
      return Promise.resolve()
    }
    if (how === 'visibly') {
      slot.status = { ...slot.status, refreshing: true }
      this.options.changed(spaceId, providerId)
    }
    slot.fetching = this.fetch(spaceId, lists, provider).finally(() => { slot.fetching = null })
    return slot.fetching
  }

  close(): void {
    this.closing.abort()
  }

  private async fetch(spaceId: string, lists: SpaceLists, provider: Provider): Promise<void> {
    const key = provider.listingKey()
    const timeout = AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS)
    let listed: readonly ListedModel[] | null
    try {
      listed = await provider.listModels(AbortSignal.any([this.closing.signal, timeout]))
    } catch (err) {
      const problem = problemOf(err, timeout.aborted)
      this.options.log.warn('model list not fetched, keeping what the provider had', { spaceId, providerId: provider.id, problem: problem.problem, httpStatus: problem.httpStatus })
      this.settle(spaceId, provider, { ...this.status(spaceId, provider.id), refreshing: false, ...problem })
      return
    }
    if (listed === null) {
      this.settle(spaceId, provider, { ...CATALOG_ONLY, problem: 'unsupported' })
      return
    }
    if (lists.slots.get(provider.id)?.provider !== provider || this.closing.signal.aborted) return
    const fetchedAt = this.options.now()
    const adopted = adoptListed(provider, listed, this.referenceOf(provider))
    lists.cached.set(provider.id, { key, fetchedAt, models: [...listed] })
    this.settle(spaceId, provider, adopted ? { ...CATALOG_ONLY, source: 'vendor', fetchedAt } : { ...CATALOG_ONLY, fetchedAt, problem: 'empty' })
    await this.save(spaceId, lists)
  }

  private referenceOf(provider: Provider): ReferenceLookup | undefined {
    return this.options.reference?.(provider)
  }

  private settle(spaceId: string, provider: Provider, status: ModelListStatus): void {
    const slot = this.spaces.get(spaceId)?.slots.get(provider.id)
    if (slot === undefined || slot.provider !== provider) return
    slot.status = status
    this.options.changed(spaceId, provider.id)
  }

  private save(spaceId: string, lists: SpaceLists): Promise<void> {
    const value = { version: MODEL_LIST_FILE_VERSION, lists: Object.fromEntries(lists.cached) }
    lists.saving = lists.saving.then(() => lists.storage.writeJson('derived', MODEL_LIST_FILE, value)).catch((err: unknown) => {
      this.options.log.warn('model lists not saved', { spaceId, err })
    })
    return lists.saving
  }
}

function slotOf(lists: SpaceLists, providerId: string): Slot {
  const existing = lists.slots.get(providerId)
  if (existing !== undefined) return existing
  const slot: Slot = { provider: null, status: CATALOG_ONLY, fetching: null }
  lists.slots.set(providerId, slot)
  return slot
}

function problemOf(err: unknown, timedOut: boolean): { readonly problem: ModelListProblem; readonly httpStatus: number | null } {
  if (timedOut || !(err instanceof ProviderHttpError) || err.status === 0) return { problem: 'unreachable', httpStatus: null }
  if (err.status === 401 || err.status === 403) return { problem: 'rejected', httpStatus: err.status }
  return { problem: 'failed', httpStatus: err.status }
}
