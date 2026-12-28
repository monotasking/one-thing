import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { modelListContract } from '@onething/contract/model-list'
import { modelsContract } from '@onething/contract/models'
import { providerOptionsContract } from '@onething/contract/provider-options'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { DEEPSEEK_API_KEY_ENV, deepseekExtension } from '../../deepseek/deepseek-extension.js'
import { lmstudioExtension } from '../../lmstudio/lmstudio-extension.js'
import { providerOptionsExtension } from '../../provider-options/provider-options-extension.js'
import { MODEL_LISTS_ENV, modelListExtension } from '../model-list-extension.js'
import { MODELS_DEV_ENV, MODELS_DEV_FILE } from '../model-list-models-dev.js'

interface FakeVendor {
  readonly baseUrl: string
  readonly seen: Array<{ readonly method: string; readonly url: string; readonly authorization: string | null; readonly body: Record<string, unknown> | null }>
  models: string[]
  reference: unknown
  close(): Promise<void>
}

let world: World | null = null
let vendor: FakeVendor | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
  await vendor?.close()
  vendor = null
  vi.unstubAllEnvs()
})

async function startFakeVendor(models: string[]): Promise<FakeVendor> {
  const seen: FakeVendor['seen'] = []
  const state: { models: string[]; reference: unknown } = { models, reference: {} }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += String(chunk) })
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', authorization: req.headers.authorization ?? null, body: raw.length > 0 ? JSON.parse(raw) as Record<string, unknown> : null })
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: state.models.map((id) => ({ id, object: 'model', owned_by: 'vendor' })) }))
        return
      }
      if (req.method === 'GET' && req.url === '/api/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ models: state.models.map((key) => ({ type: 'llm', key, max_context_length: 8_192 })) }))
        return
      }
      if (req.method === 'GET' && req.url === '/models-dev/api.json') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(state.reference))
        return
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '答' } }] })}\n\ndata: [DONE]\n\n`)
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`, seen,
    get models() { return state.models },
    set models(next) { state.models = next },
    get reference() { return state.reference },
    set reference(next) { state.reference = next },
    close: () => new Promise((resolve) => { server.close(() => resolve()) }),
  }
}

async function until<T>(label: string, read: () => Promise<T | undefined>): Promise<T> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等不到:${label}`)
}

describe('model-list 扩展:模型列表从厂商那边现拉', () => {
  it('填了服务地址又加了钥匙:列表从那个地址的 /models 拉,资料表里有的用表里的,没有的照样列出、estimated 说哪几格是缺省、思考档按那一家的型号规则认(没选档就不发);新模型能对话,请求打到新地址;刷新拿到厂商新加的;重起之后同一把钥匙直接用存着的、不出网', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    vi.stubEnv(MODEL_LISTS_ENV, '')
    vendor = await startFakeVendor(['deepseek-flash', 'deepseek-v9'])
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension, modelListExtension] })
    const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
    const lists = client.of(modelListContract)
    const status = async () => (await lists.queries.status({})).providers.find((row) => row.providerId === 'deepseek')
    expect(await status()).toMatchObject({ source: 'catalog', problem: 'no-credentials' })
    expect((await client.of(providerOptionsContract).commands.setBaseUrl({ providerId: 'deepseek', baseUrl: `${vendor.baseUrl}/` })).baseUrl).toEqual({ value: vendor.baseUrl, fallback: 'https://api.deepseek.com' })
    await w.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-relay' })
    await until('列表换成厂商那一份', async () => ((await status())?.source === 'vendor' ? true : undefined))
    expect(vendor.seen.filter((one) => one.url === '/v1/models').map((one) => one.authorization)).toEqual(['Bearer sk-relay'])
    const models = client.of(modelsContract)
    const listed = await models.queries.list({ providerId: 'deepseek' })
    expect(listed.models.map((model) => [model.id, model.contextWindow, model.estimated])).toEqual([
      ['deepseek-flash', 1_048_576, []],
      ['deepseek-v9', 128_000, ['contextWindow', 'maxOutputTokens', 'price']],
    ])
    expect(listed.models.find((model) => model.id === 'deepseek-v9')?.thinking).toEqual({ levels: ['off', 'low', 'high', 'max'], default: 'high', configured: null })

    const session = await w.sessions.create({ settings: { model: { providerId: 'deepseek', modelId: 'deepseek-v9' } } })
    await session.send({ text: '新模型你好' })
    await session.idle()
    const chat = vendor.seen.find((one) => one.url === '/v1/chat/completions')
    expect(chat?.body).toMatchObject({ model: 'deepseek-v9' })
    expect(chat?.body).not.toHaveProperty('reasoning')
    expect(chat?.body).not.toHaveProperty('reasoning_effort')
    expect(chat?.body).not.toHaveProperty('thinking')
    expect((await w.sessions.readLedger(session.id)).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })

    vendor.models = ['deepseek-flash', 'deepseek-v9', 'deepseek-v10']
    const refreshed = await lists.commands.refresh({ providerId: 'deepseek' })
    expect(refreshed.providers.find((row) => row.providerId === 'deepseek')).toMatchObject({ source: 'vendor', refreshing: false, problem: null })
    expect((await models.queries.list({ providerId: 'deepseek' })).models.map((model) => model.id)).toEqual(['deepseek-flash', 'deepseek-v10', 'deepseek-v9'])
    await expect(lists.commands.refresh({ providerId: 'ghost' })).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })

    const fetchedBefore = vendor.seen.filter((one) => one.url === '/v1/models').length
    const reopened = world = await w.reopen()
    const again = new Client(new Transport({ baseUrl: reopened.address!.baseUrl, token: reopened.address!.token }))
    expect((await again.of(modelsContract).queries.list({ providerId: 'deepseek' })).models.map((model) => model.id)).toEqual(['deepseek-flash', 'deepseek-v10', 'deepseek-v9'])
    expect(vendor.seen.filter((one) => one.url === '/v1/models').length).toBe(fetchedBefore)
  })

  it('在一个空间停用的那一家不去拉;没钥匙的那一家不出网、状态 no-credentials;没有列表接口的(假服务商)状态 unsupported 照旧列资料表', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    vi.stubEnv(MODEL_LISTS_ENV, '')
    vendor = await startFakeVendor(['deepseek-flash'])
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension, modelListExtension] })
    const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
    await w.spaces.create({ id: 'work', name: '工作' })
    await client.of(providerOptionsContract).commands.setEnabled({ providerId: 'deepseek', enabled: false, spaceId: 'work' })
    await client.of(providerOptionsContract).commands.setBaseUrl({ providerId: 'deepseek', baseUrl: vendor.baseUrl, spaceId: 'work' })
    await w.credentials.of('work').add({ providerId: 'deepseek', secret: 'sk-work' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(vendor.seen).toEqual([])
    const rows = (await client.of(modelListContract).queries.status({ spaceId: 'work' })).providers
    expect(rows.find((row) => row.providerId === 'deepseek')).toMatchObject({ source: 'catalog', problem: null })
    expect((await client.of(modelListContract).queries.status({})).providers.find((row) => row.providerId === 'deepseek')).toMatchObject({ problem: 'no-credentials' })
    await client.of(modelListContract).commands.refresh({ providerId: 'fake' })
    expect((await client.of(modelListContract).queries.status({})).providers.find((row) => row.providerId === 'fake')).toMatchObject({ source: 'catalog', problem: 'unsupported' })
    await client.of(providerOptionsContract).commands.setEnabled({ providerId: 'deepseek', enabled: true, spaceId: 'work' })
    await until('启用之后补拉', async () => (vendor!.seen.some((one) => one.url === '/v1/models' && one.authorization === 'Bearer sk-work') ? true : undefined))
  })

  it('models.dev 兜底(地址由环境变量换成本机假文件):厂商列表没给的上下文、单价、思考档从 models.dev 补;没钥匙、只有资料表时资料表里的型号也先听 models.dev;拉到的只存用到的那几家;一天之内重起不再出网', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    vi.stubEnv(MODEL_LISTS_ENV, '')
    vendor = await startFakeVendor(['deepseek-flash', 'deepseek-v9'])
    vendor.reference = {
      deepseek: { id: 'deepseek', models: {
        'deepseek-v9': { id: 'deepseek-v9', reasoning: true, reasoning_options: [{ type: 'toggle' }, { type: 'effort', values: ['low', 'high', 'max'] }], limit: { context: 1_048_576, output: 393_216 }, cost: { input: 0.15, output: 0.6 }, modalities: { input: ['text', 'image'], output: ['text'] } },
        'deepseek-v4-pro': { id: 'deepseek-v4-pro', reasoning: true, limit: { context: 160_000, output: 64_000 }, cost: { input: 0.5, output: 2 } },
      } },
      'some-other-vendor': { id: 'some-other-vendor', models: { x: { id: 'x', reasoning: false } } },
    }
    vi.stubEnv(MODELS_DEV_ENV, `${vendor.baseUrl.replace(/\/v1$/, '')}/models-dev/api.json`)
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension, modelListExtension] })
    const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
    const models = client.of(modelsContract)
    const card = async (id: string) => (await models.queries.list({ providerId: 'deepseek', includeDisabled: true })).models.find((model) => model.id === id)
    await until('没钥匙时资料表里的 deepseek-v4-pro 也用上 models.dev 的上下文', async () => ((await card('deepseek-v4-pro'))?.contextWindow === 160_000 ? true : undefined))
    expect(await card('deepseek-v4-pro')).toMatchObject({ contextWindow: 160_000, maxOutputTokens: 64_000, pricePerMillionTokens: { input: 0.5, output: 2 }, thinking: { levels: ['off', 'low', 'high', 'max'], default: 'high' } })
    expect(vendor.seen.filter((one) => one.url === '/models-dev/api.json')).toHaveLength(1)

    await client.of(providerOptionsContract).commands.setBaseUrl({ providerId: 'deepseek', baseUrl: vendor.baseUrl })
    await w.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-relay' })
    await until('列表换成厂商那一份', async () => ((await card('deepseek-v9')) === undefined ? undefined : true))
    expect(await card('deepseek-v9')).toEqual({
      providerId: 'deepseek', id: 'deepseek-v9', contextWindow: 1_048_576, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0.15, output: 0.6 },
      tokenizer: expect.any(String), inputs: { image: true, document: false }, tools: true, imageOutput: false, source: 'builtin', estimated: [],
      thinking: { levels: ['off', 'low', 'high', 'max'], default: 'high', configured: null },
    })
    const saved = await w.storage.extensionSpace('model-list', ['derived']).readJson<{ providers: Record<string, unknown> }>('derived', MODELS_DEV_FILE)
    expect(Object.keys(saved?.providers ?? {})).toEqual(['deepseek'])

    const reopened = world = await w.reopen()
    const again = new Client(new Transport({ baseUrl: reopened.address!.baseUrl, token: reopened.address!.token }))
    expect((await again.of(modelsContract).queries.list({ providerId: 'deepseek' })).models.find((model) => model.id === 'deepseek-v9')?.contextWindow).toBe(1_048_576)
    expect(vendor.seen.filter((one) => one.url === '/models-dev/api.json')).toHaveLength(1)
  })

  it('本机那几家装的模型换了:modelList.recheck 重读到新的,重启后端也自己重读;云端的一次都不重拉', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    vi.stubEnv(MODEL_LISTS_ENV, '')
    vi.stubEnv(MODELS_DEV_ENV, 'off')
    const source = vendor = await startFakeVendor(['one'])
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension, lmstudioExtension, modelListExtension] })
    const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
    const options = client.of(providerOptionsContract)
    await options.commands.setBaseUrl({ providerId: 'deepseek', baseUrl: source.baseUrl })
    await w.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-cloud' })
    await options.commands.setBaseUrl({ providerId: 'lmstudio', baseUrl: source.baseUrl })
    await options.commands.setEnabled({ providerId: 'lmstudio', enabled: true })
    const modelsOf = async (one: Client, providerId: string) => (await one.of(modelsContract).queries.list({ providerId })).models.map((model) => model.id).join(',')
    await until('两家都读到第一份', async () => (await modelsOf(client, 'lmstudio') === 'one' && (await modelsOf(client, 'deepseek')).includes('one') ? true : undefined))
    const cloudReads = () => source.seen.filter((one) => one.url === '/v1/models').length
    const before = cloudReads()
    source.models = ['two']
    await client.of(modelListContract).commands.recheck({})
    expect(await modelsOf(client, 'lmstudio')).toBe('two')
    source.models = ['three']
    const reopened = world = await w.reopen()
    const again = new Client(new Transport({ baseUrl: reopened.address!.baseUrl, token: reopened.address!.token }))
    await until('重启之后自己读到第三份', async () => (await modelsOf(again, 'lmstudio') === 'three' ? true : undefined))
    expect(cloudReads()).toBe(before)
    await expect(again.of(modelListContract).commands.recheck({ providerId: 'ghost' })).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
  })
})
