import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NO_THINKING, Provider, ProviderHttpError, type ListedModel, type ModelInfo, type ProviderCapabilities, type ProviderStreamResult } from '@onething/backend-next/extension'
import { ExtensionStorageSpace } from '@onething/backend-next/storage'
import { noopLogger } from '@onething/backend-next/logging'
import { MODEL_LIST_FILE, MODEL_LIST_FILE_VERSION, MODEL_LIST_MAX_AGE_MS, ModelListFetcher } from '../model-list-fetch.js'

const KNOWN: ModelInfo = { id: 'known', contextWindow: 64_000, maxOutputTokens: 4_000, pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels: ['off', 'high'], default: 'high' }, inputs: { image: true, document: false } }

class ListingProvider extends Provider {
  readonly id = 'vendor'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: false, imageOutput: false }
  override readonly notForChat = [/embedding/]
  calls = 0
  answer: () => Promise<readonly ListedModel[] | null> = async () => [{ id: 'known' }, { id: 'fresh' }]

  constructor(private readonly key: string, private readonly missing = false, override readonly modelsInstalledByUser = false) {
    super()
  }

  catalog(): readonly ModelInfo[] {
    return [KNOWN]
  }

  override keyMissing(): boolean {
    return this.missing
  }

  override listingKey(): string {
    return this.key
  }

  override async listModels(): Promise<readonly ListedModel[] | null> {
    this.calls += 1
    return this.answer()
  }

  async streamTurn(): Promise<ProviderStreamResult> {
    throw new Error('不发请求')
  }
}

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true })
})

async function storageWith(initial: unknown = null): Promise<ExtensionStorageSpace> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-model-list-'))
  roots.push(root)
  const storage = new ExtensionStorageSpace(root, ['derived'])
  if (initial !== null) await storage.writeJson('derived', MODEL_LIST_FILE, initial)
  return storage
}

function fetcher(options: { readonly fetchOnRegister?: boolean; readonly enabled?: boolean; readonly now?: () => number } = {}) {
  const changes: string[] = []
  const subject = new ModelListFetcher({
    fetchOnRegister: options.fetchOnRegister ?? true, enabled: () => options.enabled ?? true, now: options.now ?? (() => 5_000), log: noopLogger,
    changed: (spaceId, providerId) => { changes.push(`${spaceId}/${providerId}`) },
  })
  return { subject, changes }
}

const ids = (provider: Provider) => provider.models().map((model) => model.id)

describe('ModelListFetcher:每个空间一家服务商一份现拉的模型列表', () => {
  it('存着同一把钥匙、同一个地址拉到的列表:登记时直接用它,不出网;状态是 vendor 带上次拉到的时刻;空间还没打开时先记下,打开时补上', async () => {
    const { subject } = fetcher()
    const provider = new ListingProvider('k1')
    subject.attach('default', provider)
    expect(ids(provider)).toEqual(['known'])
    await subject.openSpace('default', await storageWith({ version: MODEL_LIST_FILE_VERSION, lists: { vendor: { key: 'k1', fetchedAt: 1_234, models: [{ id: 'known' }, { id: 'cached-new' }] } } }))
    expect(provider.calls).toBe(0)
    expect(ids(provider)).toEqual(['known', 'cached-new'])
    expect(subject.status('default', 'vendor')).toEqual({ source: 'vendor', fetchedAt: 1_234, refreshing: false, problem: null, httpStatus: null })
  })

  it('存着的列表过了一天:登记时先用着、后台重拉一次;跑着的时候到点查一遍,过期的才重拉;不自动拉或服务商关着时都不拉', async () => {
    let now = 1_000 + MODEL_LIST_MAX_AGE_MS + 1
    const stored = { version: MODEL_LIST_FILE_VERSION, lists: { vendor: { key: 'k1', fetchedAt: 1_000, models: [{ id: 'known' }, { id: 'cached' }] } } }
    const { subject } = fetcher({ now: () => now })
    await subject.openSpace('default', await storageWith(stored))
    const provider = new ListingProvider('k1')
    subject.attach('default', provider)
    expect(ids(provider)).toEqual(['known', 'cached'])
    expect(subject.status('default', 'vendor').refreshing).toBe(true)
    await subject.refresh('default', 'vendor')
    expect([provider.calls, ids(provider)]).toEqual([1, ['known', 'fresh']])

    subject.refreshExpired()
    expect(provider.calls).toBe(1)
    now += MODEL_LIST_MAX_AGE_MS + 1
    subject.refreshExpired()
    await subject.refresh('default', 'vendor')
    expect(provider.calls).toBe(2)

    for (const options of [{ fetchOnRegister: false }, { enabled: false }]) {
      const quiet = fetcher({ ...options, now: () => now })
      await quiet.subject.openSpace('default', await storageWith(stored))
      const untouched = new ListingProvider('k1')
      quiet.subject.attach('default', untouched)
      quiet.subject.refreshExpired()
      expect([untouched.calls, ids(untouched)]).toEqual([0, ['known', 'cached']])
    }
  })

  it('钥匙或地址变了(listingKey 对不上):登记时去拉,滤掉嵌入、与资料表合并、存盘、发两次 changed(开始拉、拉完)', async () => {
    const { subject, changes } = fetcher()
    const storage = await storageWith({ version: MODEL_LIST_FILE_VERSION, lists: { vendor: { key: 'old', fetchedAt: 1, models: [{ id: 'stale' }] } } })
    await subject.openSpace('default', storage)
    const provider = new ListingProvider('new')
    provider.answer = async () => [{ id: 'known' }, { id: 'fresh' }, { id: 'text-embedding-3' }]
    subject.attach('default', provider)
    await subject.refresh('default', 'vendor')
    expect(provider.calls).toBe(1)
    expect(ids(provider)).toEqual(['known', 'fresh'])
    expect(provider.model('known')).toEqual(KNOWN)
    expect(provider.model('fresh')).toEqual({ id: 'fresh', contextWindow: 128_000, maxOutputTokens: 8_192, pricePerMillionTokens: { input: 0, output: 0 }, thinking: NO_THINKING, inputs: { image: false, document: false }, estimated: ['contextWindow', 'maxOutputTokens', 'price'] })
    expect(subject.status('default', 'vendor')).toMatchObject({ source: 'vendor', fetchedAt: 5_000, problem: null, refreshing: false })
    expect(await storage.readJson('derived', MODEL_LIST_FILE)).toEqual({ version: MODEL_LIST_FILE_VERSION, lists: { vendor: { key: 'new', fetchedAt: 5_000, models: [{ id: 'known' }, { id: 'fresh' }, { id: 'text-embedding-3' }] } } })
    expect(changes).toEqual(['default/vendor', 'default/vendor'])
  })

  it('拉不到不报错:401 记 rejected、5xx 记 failed 带状态码、连不上记 unreachable,列表留着上一次拉到的;滤完一个不剩记 empty、用资料表;接口不存在记 unsupported', async () => {
    const { subject } = fetcher()
    await subject.openSpace('default', await storageWith())
    const provider = new ListingProvider('k')
    subject.attach('default', provider)
    await subject.refresh('default', 'vendor')
    expect(ids(provider)).toEqual(['known', 'fresh'])
    const outcomes: unknown[] = []
    for (const answer of [
      async () => { throw new ProviderHttpError('vendor', 401, 'bad key') },
      async () => { throw new ProviderHttpError('vendor', 503, 'down') },
      async () => { throw new TypeError('fetch failed') },
    ]) {
      provider.answer = answer
      await subject.refresh('default', 'vendor')
      const { problem, httpStatus, source } = subject.status('default', 'vendor')
      outcomes.push({ problem, httpStatus, source, models: ids(provider) })
    }
    expect(outcomes).toEqual([
      { problem: 'rejected', httpStatus: 401, source: 'vendor', models: ['known', 'fresh'] },
      { problem: 'failed', httpStatus: 503, source: 'vendor', models: ['known', 'fresh'] },
      { problem: 'unreachable', httpStatus: null, source: 'vendor', models: ['known', 'fresh'] },
    ])
    provider.answer = async () => [{ id: 'text-embedding-3' }]
    await subject.refresh('default', 'vendor')
    expect([subject.status('default', 'vendor').problem, subject.status('default', 'vendor').source, ids(provider)]).toEqual(['empty', 'catalog', ['known']])
    provider.answer = async () => null
    await subject.refresh('default', 'vendor')
    expect(subject.status('default', 'vendor').problem).toBe('unsupported')
  })

  it('没钥匙:不出网,记 no-credentials;同时点两次刷新只拉一次;拉的时候换了实例,拉回来的不套到新实例上', async () => {
    const { subject } = fetcher({ fetchOnRegister: false })
    await subject.openSpace('default', await storageWith())
    const keyless = new ListingProvider('', true)
    subject.attach('default', keyless)
    await subject.refresh('default', 'vendor')
    expect([keyless.calls, subject.status('default', 'vendor').problem]).toEqual([0, 'no-credentials'])
    const slow = new ListingProvider('a')
    let release = (): void => {}
    slow.answer = () => new Promise((resolve) => { release = () => resolve([{ id: 'from-a' }]) })
    subject.attach('default', slow)
    const first = subject.refresh('default', 'vendor')
    const second = subject.refresh('default', 'vendor')
    const swapped = new ListingProvider('b')
    subject.attach('default', swapped)
    release()
    await Promise.all([first, second])
    expect(slow.calls).toBe(1)
    expect(ids(swapped)).toEqual(['known'])
  })

  it('fetchOnRegister 关着(ONETHING_NEXT_MODEL_LISTS=off)或这一家停用了:登记时不出网,刷新照样拉;停用的那一家启用后(optionsChanged)补拉', async () => {
    const off = fetcher({ fetchOnRegister: false })
    await off.subject.openSpace('work', await storageWith())
    const provider = new ListingProvider('k')
    off.subject.attach('work', provider)
    expect(provider.calls).toBe(0)
    await off.subject.refresh('work', 'vendor')
    expect(provider.calls).toBe(1)
    const switches = { enabled: false }
    const gated = new ModelListFetcher({ fetchOnRegister: true, enabled: () => switches.enabled, now: () => 1, log: noopLogger, changed: () => {} })
    await gated.openSpace('work', await storageWith())
    const disabled = new ListingProvider('k')
    gated.attach('work', disabled)
    expect(disabled.calls).toBe(0)
    switches.enabled = true
    gated.optionsChanged('work')
    await gated.refresh('work', 'vendor')
    expect(disabled.calls).toBe(1)
  })

  it('模型由用户自己装的那几家:存的那份没过期,登记时也后台重读;recheck 只读这几家,不标 refreshing,读不到留着上一份;关掉自动拉或停用时不读', async () => {
    const stored = { version: MODEL_LIST_FILE_VERSION, lists: { vendor: { key: 'k1', fetchedAt: 4_999, models: [{ id: 'removed' }] } } }
    const { subject, changes } = fetcher()
    await subject.openSpace('default', await storageWith(stored))
    const local = new ListingProvider('k1', false, true)
    local.answer = async () => [{ id: 'installed' }]
    subject.attach('default', local)
    expect([ids(local), subject.status('default', 'vendor').refreshing]).toEqual([['removed'], false])
    await subject.recheck('default')
    expect([local.calls, ids(local), changes]).toEqual([1, ['installed'], ['default/vendor']])
    local.answer = async () => { throw new ProviderHttpError('vendor', 0, '没在运行') }
    await subject.recheck('default', 'vendor')
    expect([ids(local), subject.status('default', 'vendor').problem]).toEqual([['installed'], 'unreachable'])
    await subject.recheck('default', 'someone-else')
    expect(local.calls).toBe(2)

    for (const [options, installed] of [[{ fetchOnRegister: false }, true], [{ enabled: false }, true], [{}, false]] as const) {
      const other = fetcher(options)
      await other.subject.openSpace('default', await storageWith(stored))
      const untouched = new ListingProvider('k1', false, installed)
      other.subject.attach('default', untouched)
      await other.subject.recheck('default')
      expect([untouched.calls, ids(untouched)]).toEqual([0, ['removed']])
    }
  })
})
