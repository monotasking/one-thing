import { z } from 'zod'
import type { ThinkingLevel } from '@onething/contract/stages'
import { positiveNumber, type ExtensionApi, type ExtensionStorageSpace, type ListedModel, type ListedThinking } from '@onething/backend-next/extension'
import type { ReferenceLookup } from './model-list-merge.js'
import { listedModelSchema } from './model-list-shapes.js'

export const MODELS_DEV_ENV = 'ONETHING_NEXT_MODELS_DEV'
export const MODELS_DEV_URL = 'https://models.dev/api.json'
export const MODELS_DEV_FILE = 'models-dev.json'
export const MODELS_DEV_FILE_VERSION = 1
export const MODELS_DEV_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const MODELS_DEV_RETRY_GAP_MS = 10 * 60 * 1000
export const MODELS_DEV_TIMEOUT_MS = 60_000

type GradedLevel = Exclude<ThinkingLevel, 'off'>

const GRADED_OF_EFFORT: Readonly<Record<string, GradedLevel>> = { minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'high', max: 'high' }
const EVERY_GRADE: readonly GradedLevel[] = ['low', 'medium', 'high']

const fileSchema = z.object({
  version: z.literal(MODELS_DEV_FILE_VERSION),
  url: z.string(),
  fetchedAt: z.number(),
  providers: z.record(z.string(), z.array(listedModelSchema)),
})

interface ModelsDevFile {
  readonly version: typeof MODELS_DEV_FILE_VERSION
  readonly url: string
  readonly fetchedAt: number
  readonly providers: Readonly<Record<string, readonly ListedModel[]>>
}

export interface ModelsDevReferenceOptions {
  readonly url: string
  readonly autoRefresh: boolean
  readonly storage: ExtensionStorageSpace
  readonly fetch: typeof fetch
  readonly now: () => number
  readonly changed: () => void
  readonly log: ExtensionApi['log']
}

export class ModelsDevReference {
  private file: ModelsDevFile | null = null
  private readonly byProvider = new Map<string, ReadonlyMap<string, ListedModel>>()
  private readonly wanted = new Set<string>()
  private fetching: Promise<void> | null = null
  private lastAttempt = Number.NEGATIVE_INFINITY
  private readonly closing = new AbortController()

  constructor(private readonly options: ModelsDevReferenceOptions) {}

  async open(): Promise<void> {
    const raw = await this.options.storage.readJson<unknown>('derived', MODELS_DEV_FILE).catch((err: unknown) => {
      this.options.log.warn('models.dev cache unreadable, skipping it', { err })
      return null
    })
    const parsed = raw === null ? null : fileSchema.safeParse(raw)
    if (parsed?.success === true && parsed.data.url === this.options.url) this.adopt(parsed.data)
  }

  want(providerId: string | null): void {
    if (providerId === null) return
    this.wanted.add(providerId)
    if (!this.options.autoRefresh || this.fetching !== null) return
    const now = this.options.now()
    const stale = this.file === null || now - this.file.fetchedAt > MODELS_DEV_MAX_AGE_MS
    const missing = this.file !== null && !Object.hasOwn(this.file.providers, providerId)
    if ((stale || missing) && now - this.lastAttempt >= MODELS_DEV_RETRY_GAP_MS) void this.refresh()
  }

  lookup(providerId: string | null): ReferenceLookup | undefined {
    const models = providerId === null ? undefined : this.byProvider.get(providerId)
    return models === undefined ? undefined : (modelId) => models.get(modelId)
  }

  refresh(): Promise<void> {
    if (this.fetching !== null) return this.fetching
    this.lastAttempt = this.options.now()
    this.fetching = this.fetchOnce().finally(() => { this.fetching = null })
    return this.fetching
  }

  close(): void {
    this.closing.abort()
  }

  private async fetchOnce(): Promise<void> {
    let body: unknown
    try {
      const response = await this.options.fetch(this.options.url, { signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(MODELS_DEV_TIMEOUT_MS)]) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      body = await response.json()
    } catch (err) {
      if (!this.closing.signal.aborted) this.options.log.warn('models.dev not fetched, keeping the last copy', { url: this.options.url, err })
      return
    }
    const providers: Record<string, ListedModel[]> = {}
    for (const providerId of new Set([...this.wanted, ...Object.keys(this.file?.providers ?? {})])) providers[providerId] = referenceModelsOf(body, providerId)
    const file: ModelsDevFile = { version: MODELS_DEV_FILE_VERSION, url: this.options.url, fetchedAt: this.options.now(), providers }
    this.adopt(file)
    this.options.changed()
    await this.options.storage.writeJson('derived', MODELS_DEV_FILE, file).catch((err: unknown) => {
      this.options.log.warn('models.dev cache not saved', { err })
    })
  }

  private adopt(file: ModelsDevFile): void {
    this.file = file
    this.byProvider.clear()
    for (const [providerId, models] of Object.entries(file.providers)) this.byProvider.set(providerId, new Map(models.map((model) => [model.id, model])))
  }
}

export function referenceModelsOf(body: unknown, providerId: string): ListedModel[] {
  const provider = recordOf(recordOf(body)?.[providerId])
  const models = recordOf(provider?.models)
  if (models === undefined) return []
  return Object.values(models).flatMap((raw) => {
    const model = recordOf(raw)
    return model === undefined || typeof model.id !== 'string' || model.id.length === 0 ? [] : [referenceModelOf(model, model.id)]
  })
}

function referenceModelOf(raw: Readonly<Record<string, unknown>>, id: string): ListedModel {
  const limit = recordOf(raw.limit)
  const cost = recordOf(raw.cost)
  const contextWindow = positiveNumber(limit?.context)
  const maxOutputTokens = positiveNumber(limit?.output)
  const price = typeof cost?.input === 'number' && typeof cost.output === 'number' && cost.input >= 0 && cost.output >= 0 ? { input: cost.input, output: cost.output } : undefined
  const modalities = recordOf(raw.modalities)
  const inputs = Array.isArray(modalities?.input) ? { image: modalities.input.includes('image'), document: modalities.input.includes('pdf') } : undefined
  const thinking = thinkingOf(raw)
  return {
    id,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    ...(price === undefined ? {} : { pricePerMillionTokens: price }),
    ...(thinking === undefined ? {} : { thinking }),
    ...(inputs === undefined ? {} : { inputs }),
  }
}

function thinkingOf(raw: Readonly<Record<string, unknown>>): ListedThinking | undefined {
  if (typeof raw.reasoning !== 'boolean') return undefined
  if (!raw.reasoning) return { thinks: false }
  const options = (Array.isArray(raw.reasoning_options) ? raw.reasoning_options : []).map(recordOf).filter((option): option is Readonly<Record<string, unknown>> => option !== undefined)
  const efforts = options.filter((option) => option.type === 'effort').flatMap((option) => (Array.isArray(option.values) ? option.values.filter((value): value is string => typeof value === 'string') : []))
  const graded = new Set(efforts.flatMap((effort) => (Object.hasOwn(GRADED_OF_EFFORT, effort) ? [GRADED_OF_EFFORT[effort]] : [])))
  if (options.some((option) => option.type === 'budget_tokens')) for (const level of EVERY_GRADE) graded.add(level)
  const switchable = options.some((option) => option.type === 'toggle') || efforts.includes('none')
  return {
    thinks: true,
    ...(graded.size === 0 ? {} : { graded: EVERY_GRADE.filter((level) => graded.has(level)) }),
    ...(switchable ? { switchable: true } : {}),
  }
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
