import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ExtensionStorageSpace } from '@onething/backend-next/storage'
import { noopLogger } from '@onething/backend-next/logging'
import { MODELS_DEV_FILE, MODELS_DEV_MAX_AGE_MS, MODELS_DEV_RETRY_GAP_MS, ModelsDevReference, referenceModelsOf } from '../model-list-models-dev.js'

const BODY = {
  anthropic: { id: 'anthropic', models: {
    'claude-haiku-5-5': { id: 'claude-haiku-5-5', tool_call: true, reasoning: true, reasoning_options: [{ type: 'toggle' }, { type: 'effort', values: ['low', 'medium', 'high', 'xhigh', 'max'] }], limit: { context: 1_000_000, output: 128_000 }, cost: { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125, tiers: [{ input: 0.5, output: 2.5, cache_read: 0.05, cache_write: 0.625, tier: { type: 'context', size: 100_000 } }, { input: 9, output: 9, tier: { type: 'someday', size: 1 } }] }, modalities: { input: ['text', 'image', 'pdf'], output: ['text'] } },
    'claude-sonnet-4-5': { id: 'claude-sonnet-4-5', reasoning: true, reasoning_options: [{ type: 'budget_tokens', min: 1024 }], limit: { context: 200_000, output: 64_000 }, cost: { input: 3, output: 15 } },
  } },
  openai: { id: 'openai', models: {
    'gpt-5': { id: 'gpt-5', reasoning: true, reasoning_options: [{ type: 'effort', values: ['minimal', 'low', 'medium', 'high'] }] },
    'gpt-5.5': { id: 'gpt-5.5', reasoning: true, reasoning_options: [{ type: 'effort', values: ['none', 'low', 'medium', 'high', 'xhigh'] }] },
    'gpt-4o': { id: 'gpt-4o', reasoning: false, limit: { context: 128_000, output: 16_384 } },
    'gpt-image': { id: 'gpt-image', limit: { context: 1_024, output: 0 } },
  } },
  'kimi-code-plan-cn': { id: 'kimi-code-plan-cn', models: { k3: { id: 'k3', reasoning: true, reasoning_options: [{ type: 'effort', values: ['none', 'low', 'high', 'max'] }] } } },
  unused: { id: 'unused', models: { x: { id: 'x', reasoning: false } } },
}

describe('models.dev 的一个模型换成一层资料', () => {
  it('档名照厂商的原样收(minimal 到 max);只给预算的算低中高三档;有 toggle 或 effort 里有 none 才算能关;没说的不填;上下文、输出、单价、收图收 PDF 照抄,0 当不知道', () => {
    const byId = (provider: string) => new Map(referenceModelsOf(BODY, provider).map((model) => [model.id, model]))
    const anthropic = byId('anthropic')
    expect(anthropic.get('claude-haiku-5-5')).toEqual({ id: 'claude-haiku-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, longContext: [{ aboveInputTokens: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }] }, inputs: { image: true, document: true }, tools: true, imageOutput: false, thinking: { thinks: true, graded: ['low', 'medium', 'high', 'xhigh', 'max'], switchable: true } })
    expect(anthropic.get('claude-sonnet-4-5')?.thinking).toEqual({ thinks: true, graded: ['low', 'medium', 'high'] })
    const openai = byId('openai')
    expect(openai.get('gpt-5')?.thinking).toEqual({ thinks: true, graded: ['minimal', 'low', 'medium', 'high'] })
    expect(openai.get('gpt-5.5')?.thinking).toEqual({ thinks: true, graded: ['low', 'medium', 'high', 'xhigh'], switchable: true })
    expect(openai.get('gpt-4o')).toEqual({ id: 'gpt-4o', contextWindow: 128_000, maxOutputTokens: 16_384, thinking: { thinks: false } })
    expect(openai.get('gpt-image')).toEqual({ id: 'gpt-image', contextWindow: 1_024 })
    expect(byId('kimi-code-plan-cn').get('k3')?.thinking).toEqual({ thinks: true, graded: ['low', 'high', 'max'], switchable: true })
    expect(referenceModelsOf(BODY, 'nobody')).toEqual([])
    expect(referenceModelsOf('不是 JSON 对象', 'openai')).toEqual([])
  })
})

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true })
})

async function storage(): Promise<ExtensionStorageSpace> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-models-dev-'))
  roots.push(root)
  return new ExtensionStorageSpace(root, ['derived'])
}

function reference(space: ExtensionStorageSpace, options: { readonly autoRefresh?: boolean; readonly answer?: () => Promise<Response>; readonly url?: string } = {}) {
  const clock = { now: 10_000_000 }
  const fetched: string[] = []
  let changes = 0
  const subject = new ModelsDevReference({
    url: options.url ?? 'http://127.0.0.1:9/api.json',
    autoRefresh: options.autoRefresh ?? true,
    storage: space,
    fetch: async (input) => {
      fetched.push(String(input))
      return options.answer ? options.answer() : new Response(JSON.stringify(BODY), { status: 200, headers: { 'content-type': 'application/json' } })
    },
    now: () => clock.now,
    changed: () => { changes += 1 },
    log: noopLogger,
  })
  return { subject, clock, fetched, changes: () => changes }
}

describe('ModelsDevReference:后台拉一份、只存用到的几家、一天内不重拉', () => {
  it('第一次要到一家时去拉;只存要过的几家(没收录的记成空);拉完通知一次;查得到要过的那几家', async () => {
    const space = await storage()
    const one = reference(space)
    await one.subject.open()
    one.subject.want('openai')
    one.subject.want('kimi-code-plan-cn')
    one.subject.want('nobody-here')
    await one.subject.refresh()
    expect(one.fetched).toEqual(['http://127.0.0.1:9/api.json'])
    expect(one.changes()).toBe(1)
    expect(one.subject.lookup('openai')?.('gpt-5.5')?.thinking).toEqual({ thinks: true, graded: ['low', 'medium', 'high', 'xhigh'], switchable: true })
    expect(one.subject.lookup('anthropic')).toBeUndefined()
    expect(one.subject.lookup(null)).toBeUndefined()
    const saved = await space.readJson<{ providers: Record<string, unknown[]> }>('derived', MODELS_DEV_FILE)
    expect(Object.keys(saved?.providers ?? {}).sort()).toEqual(['kimi-code-plan-cn', 'nobody-here', 'openai'])
    expect(saved?.providers['nobody-here']).toEqual([])
  })

  it('重起:缓存一天之内直接用、不出网;过了一天、或者要到一家缓存里没有的(隔十分钟以上)才在后台再拉', async () => {
    const space = await storage()
    const first = reference(space)
    first.subject.want('openai')
    await first.subject.refresh()
    const second = reference(space)
    await second.subject.open()
    second.subject.want('openai')
    expect(second.fetched).toEqual([])
    expect(second.subject.lookup('openai')?.('gpt-4o')?.contextWindow).toBe(128_000)
    second.subject.want('anthropic')
    await second.subject.refresh()
    expect(second.fetched).toHaveLength(1)
    second.subject.want('xai')
    expect(second.fetched).toHaveLength(1)
    second.clock.now += MODELS_DEV_RETRY_GAP_MS
    second.subject.want('xai')
    await second.subject.refresh()
    expect(second.fetched).toHaveLength(2)
    const third = reference(space)
    await third.subject.open()
    third.clock.now += MODELS_DEV_RETRY_GAP_MS + MODELS_DEV_MAX_AGE_MS + 1
    third.subject.want('openai')
    await third.subject.refresh()
    expect(third.fetched).toHaveLength(1)
  })

  it('拉不到不报错、留着上次那份;没有缓存时这一层就是空的;autoRefresh 关着不出网;换了地址不认旧缓存', async () => {
    const space = await storage()
    const ok = reference(space)
    ok.subject.want('openai')
    await ok.subject.refresh()
    const failing = reference(space, { answer: async () => new Response('busy', { status: 503 }) })
    await failing.subject.open()
    failing.clock.now += MODELS_DEV_MAX_AGE_MS + 1
    failing.subject.want('openai')
    await failing.subject.refresh()
    expect(failing.changes()).toBe(0)
    expect(failing.subject.lookup('openai')?.('gpt-5')).toBeDefined()
    const offline = reference(await storage(), { autoRefresh: false })
    await offline.subject.open()
    offline.subject.want('openai')
    expect(offline.fetched).toEqual([])
    expect(offline.subject.lookup('openai')).toBeUndefined()
    const moved = reference(space, { url: 'http://127.0.0.1:9/other.json', autoRefresh: false })
    await moved.subject.open()
    expect(moved.subject.lookup('openai')).toBeUndefined()
  })
})
