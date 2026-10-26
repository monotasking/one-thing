import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { modelsContract } from '@onething/contract/models'
import { openaiCompatibleContract } from '@onething/contract/openai-compatible'
import { providerOptionsContract } from '@onething/contract/provider-options'
import type { ThinkingLevel } from '@onething/contract/stages'
import { createStderrLogger } from '@onething/backend-next/logging'
import { CompatibleEndpointProvider } from '../openai-compatible-provider.js'
import { assembleBackend, type Backend } from '../../../backend.js'
import { deepseekExtension } from '../../deepseek/deepseek-extension.js'
import { MODEL_LISTS_ENV, modelListExtension } from '../../model-list/model-list-extension.js'
import { providerOptionsExtension } from '../../provider-options/provider-options-extension.js'
import { openaiCompatibleExtension } from '../openai-compatible-extension.js'

const KEY_ENV = 'ONETHING_NEXT_TEST_COMPATIBLE_KEY'
const backendFetch = globalThis.fetch

interface SeenRequest {
  readonly url: string
  readonly authorization: string | null
  readonly body: Record<string, unknown>
}

let root: string
let backend: Backend | null = null
const requests: SeenRequest[] = []
const logLines: string[] = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-openai-compatible-'))
  requests.length = 0
  logLines.length = 0
  vi.stubEnv(KEY_ENV, 'sk-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null
    const headers = request === null ? new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]) : request.headers
    const bodyText = request === null ? String(init?.body) : await request.text()
    requests.push({ url: request === null ? String(input) : request.url, authorization: headers.get('authorization'), body: JSON.parse(bodyText) as Record<string, unknown> })
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`, { status: 200 })
  })
})
afterEach(async () => {
  await backend?.dispose()
  backend = null
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fs.rm(root, { recursive: true, force: true })
})

async function assemble(withLists = false): Promise<Backend> {
  backend = await assembleBackend({
    storeRoot: path.join(root, 'store'), extensions: [...(withLists ? [providerOptionsExtension] : []), deepseekExtension, openaiCompatibleExtension, ...(withLists ? [modelListExtension] : [])], defaults: { providerId: 'deepseek', modelId: 'deepseek-flash' },
    http: {}, log: createStderrLogger('test', (line) => { logLines.push(line) }),
  })
  return backend
}

function endpointsClient(b: Backend): ContractClient<typeof openaiCompatibleContract> {
  const address = b.address()!
  return new Client(new Transport({ baseUrl: address.baseUrl, token: address.token, fetch: backendFetch })).of(openaiCompatibleContract)
}

const model = (id: string, extra: Record<string, unknown> = {}) => ({ id, contextWindow: 32_000, maxOutputTokens: 4_096, ...extra })
const endpoint = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `端点 ${id}`, baseUrl: `http://${id}.test/v1`, apiKeyEnv: KEY_ENV, thinkingWire: 'none', models: [model(`${id}-m`)], ...extra })

async function setEndpoints(b: Backend, endpoints: readonly Record<string, unknown>[]): Promise<void> {
  await b.settings.patch('openai-compatible', { endpoints }, 'default')
}

async function send(b: Backend, providerId: string, modelId: string, thinking?: ThinkingLevel): Promise<SeenRequest> {
  const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
  await b.providers.get('default', providerId).streamTurn({
    modelId, system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: thinking === undefined ? {} : { thinking }, signal: new AbortController().signal,
  }, sink)
  return requests.at(-1)!
}

function skippedWarnings(): Array<{ endpointId: string; problems: string[] }> {
  return logLines.map((line) => JSON.parse(line) as { level: string; msg: string; endpointId: string; problems: string[] })
    .filter((row) => row.level === 'warn' && row.msg === 'openai-compatible endpoint skipped')
    .map((row) => ({ endpointId: row.endpointId, problems: row.problems }))
}

describe('openai-compatible 扩展:设置 → 服务商', () => {
  it('两条端点各登记一个服务商(登记者 ext:openai-compatible),模型表照设置;没写的 thinking / inputs / 单价取缺省(不会思考、只收文本、0);会思考的模型让 capabilities.reasoning 为真', async () => {
    const b = await assemble()
    await setEndpoints(b, [
      endpoint('local-a'),
      endpoint('local-b', { models: [
        model('plain'),
        model('thinker', { pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels: ['off', 'low', 'high'], default: 'low' }, inputs: { image: true, document: false } }),
      ] }),
    ])
    expect((await endpointsClient(b).queries.endpoints({})).endpoints).toEqual([
      { id: 'local-a', name: '端点 local-a', baseUrl: 'http://local-a.test/v1', thinkingWire: 'none', models: ['local-a-m'], problem: null },
      { id: 'local-b', name: '端点 local-b', baseUrl: 'http://local-b.test/v1', thinkingWire: 'none', models: ['plain', 'thinker'], problem: null },
    ])
    expect([b.providers.originOf('default', 'local-a'), b.providers.originOf('default', 'local-b')]).toEqual(['ext:openai-compatible', 'ext:openai-compatible'])
    expect(b.providers.get('default', 'local-a').models()).toEqual([{ id: 'local-a-m', contextWindow: 32_000, maxOutputTokens: 4_096, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } }])
    expect(b.providers.get('default', 'local-b').models()).toEqual([
      { id: 'plain', contextWindow: 32_000, maxOutputTokens: 4_096, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } },
      { id: 'thinker', contextWindow: 32_000, maxOutputTokens: 4_096, pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels: ['off', 'low', 'high'], default: 'low' }, inputs: { image: true, document: false } },
    ])
    expect(b.providers.get('default', 'local-a').capabilities).toEqual({ tools: true, reasoning: false, imageOutput: false })
    expect(b.providers.get('default', 'local-b').capabilities).toEqual({ tools: true, reasoning: true, imageOutput: false })
    const seen = await send(b, 'local-b', 'thinker')
    expect(seen.url).toBe('http://local-b.test/v1/chat/completions')
    expect(seen.body.model).toBe('thinker')
  })

  it('thinkingWire:none 时明确选了思考档位也不发字段;reasoning_effort 时明确选了才发 reasoning_effort(没选不发)', async () => {
    const b = await assemble()
    const thinker = model('t', { thinking: { levels: ['off', 'low', 'high'], default: 'off' } })
    await setEndpoints(b, [endpoint('wire-none', { models: [thinker] }), endpoint('wire-effort', { thinkingWire: 'reasoning_effort', models: [thinker] })])
    await endpointsClient(b).queries.endpoints({})
    expect((await send(b, 'wire-none', 't', 'high')).body).not.toHaveProperty('reasoning_effort')
    expect((await send(b, 'wire-effort', 't', 'high')).body.reasoning_effort).toBe('high')
    expect((await send(b, 'wire-effort', 't', 'low')).body.reasoning_effort).toBe('low')
    expect((await send(b, 'wire-effort', 't')).body).not.toHaveProperty('reasoning_effort')
  })

  it('四种思考写法(选了档才发):OpenAI 式 reasoning_effort、千问式 enable_thinking、thinking.type、vLLM / SGLang 的 chat_template_kwargs;手写里没写档的模型按写法有档;思考字读 reasoning_content,没有再读 reasoning', async () => {
    const b = await assemble()
    await setEndpoints(b, [
      endpoint('w-effort', { thinkingWire: 'reasoning_effort' }),
      endpoint('w-qwen', { thinkingWire: 'enable_thinking' }),
      endpoint('w-type', { thinkingWire: 'thinking_type' }),
      endpoint('w-vllm', { thinkingWire: 'chat_template_kwargs' }),
    ])
    await endpointsClient(b).queries.endpoints({})
    expect(b.providers.get('default', 'w-effort').model('w-effort-m')?.thinking).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'medium' })
    expect(b.providers.get('default', 'w-qwen').model('w-qwen-m')?.thinking).toEqual({ levels: ['off', 'high'], default: 'high' })
    expect(b.providers.get('default', 'w-type').capabilities.reasoning).toBe(true)
    const fields = (body: Record<string, unknown>) => ({ reasoning_effort: body.reasoning_effort, enable_thinking: body.enable_thinking, thinking: body.thinking, chat_template_kwargs: body.chat_template_kwargs })
    const none = { reasoning_effort: undefined, enable_thinking: undefined, thinking: undefined, chat_template_kwargs: undefined }
    expect(fields((await send(b, 'w-effort', 'w-effort-m', 'off')).body)).toEqual({ ...none, reasoning_effort: 'none' })
    expect(fields((await send(b, 'w-effort', 'w-effort-m', 'medium')).body)).toEqual({ ...none, reasoning_effort: 'medium' })
    expect(fields((await send(b, 'w-qwen', 'w-qwen-m', 'high')).body)).toEqual({ ...none, enable_thinking: true })
    expect(fields((await send(b, 'w-qwen', 'w-qwen-m', 'off')).body)).toEqual({ ...none, enable_thinking: false })
    expect(fields((await send(b, 'w-type', 'w-type-m', 'high')).body)).toEqual({ ...none, thinking: { type: 'enabled' } })
    expect(fields((await send(b, 'w-type', 'w-type-m', 'off')).body)).toEqual({ ...none, thinking: { type: 'disabled' } })
    expect(fields((await send(b, 'w-vllm', 'w-vllm-m', 'high')).body)).toEqual({ ...none, chat_template_kwargs: { enable_thinking: true } })
    expect(fields((await send(b, 'w-vllm', 'w-vllm-m')).body)).toEqual(none)
    expect(b.providers.get('default', 'w-type').models().find((one) => one.id === 'w-type-m')).toBeDefined()
  })

  it('改设置按差集走:没改的端点实例不动;改了 baseUrl 的注销重登、下一次请求打到新地址;新端点登记;删掉的注销;扩展停用后全部注销', async () => {
    const b = await assemble()
    await setEndpoints(b, [endpoint('keep'), endpoint('move')])
    await endpointsClient(b).queries.endpoints({})
    const kept = b.providers.get('default', 'keep')
    const moved = b.providers.get('default', 'move')
    expect((await send(b, 'move', 'move-m')).url).toBe('http://move.test/v1/chat/completions')
    await setEndpoints(b, [endpoint('keep'), endpoint('move', { baseUrl: 'http://moved.test/v2' }), endpoint('added')])
    await endpointsClient(b).queries.endpoints({})
    expect(b.providers.get('default', 'keep')).toBe(kept)
    expect(b.providers.get('default', 'move')).not.toBe(moved)
    expect((await send(b, 'move', 'move-m')).url).toBe('http://moved.test/v2/chat/completions')
    expect(b.providers.originOf('default', 'added')).toBe('ext:openai-compatible')
    const added = b.providers.get('default', 'added')
    await setEndpoints(b, [endpoint('added')])
    expect((await endpointsClient(b).queries.endpoints({})).endpoints.map((card) => card.id)).toEqual(['added'])
    expect([b.providers.has('default', 'keep'), b.providers.has('default', 'move'), b.providers.get('default', 'added')]).toEqual([false, false, added])
    await b.host.deactivate('openai-compatible')
    expect(b.providers.has('default', 'added')).toBe(false)
    expect(b.providers.originOf('default', 'deepseek')).toBe('ext:deepseek')
  })

  it('不合法的条目(baseUrl 不是 http(s) 网址、不是网址、id 不合规矩、缺省档位不在 levels 里、id 与前面一条重复、与内置 deepseek 撞名)记 warn、跳过,别的照登;没写模型的照登(模型列表从端点现拉);deepseek 仍是内置那家', async () => {
    const b = await assemble()
    await setEndpoints(b, [
      endpoint('good'),
      endpoint('ftp-url', { baseUrl: 'ftp://files.test/v1' }),
      endpoint('not-url', { baseUrl: 'not a url' }),
      endpoint('Bad_Id'),
      endpoint('no-models', { models: [] }),
      endpoint('bad-default', { models: [model('m', { thinking: { levels: ['off', 'low'], default: 'high' } })] }),
      endpoint('good', { baseUrl: 'http://second-good.test/v1' }),
      endpoint('deepseek'),
      endpoint('also-good'),
    ])
    const cards = (await endpointsClient(b).queries.endpoints({})).endpoints
    expect(cards.map((card) => [card.id, card.problem])).toEqual([
      ['good', null],
      ['ftp-url', 'baseUrl:要是 http 或 https 网址'],
      ['not-url', 'baseUrl:要是 http 或 https 网址'],
      ['Bad_Id', 'id:只许小写字母开头,后面是小写字母、数字或连字符'],
      ['no-models', null],
      ['bad-default', 'models.0.thinking:缺省思考档位不在 levels 里'],
      ['good', 'id good 与前面一条重复'],
      ['deepseek', '登记不上:空间 default 里服务商 id 重复:deepseek'],
      ['also-good', null],
    ])
    expect(skippedWarnings().map((warning) => warning.endpointId)).toEqual(['ftp-url', 'not-url', 'Bad_Id', 'bad-default', 'good', 'deepseek'])
    expect(skippedWarnings().at(-1)?.problems).toEqual(['登记不上:空间 default 里服务商 id 重复:deepseek'])
    expect([b.providers.originOf('default', 'good'), b.providers.originOf('default', 'also-good'), b.providers.originOf('default', 'deepseek')]).toEqual(['ext:openai-compatible', 'ext:openai-compatible', 'ext:deepseek'])
    expect(['ftp-url', 'not-url', 'Bad_Id', 'bad-default'].map((id) => b.providers.has('default', id))).toEqual([false, false, false, false])
    expect(b.providers.get('default', 'no-models').models()).toEqual([])
    expect((await send(b, 'good', 'good-m')).url).toBe('http://good.test/v1/chat/completions')
  })

  it('钥匙先取凭证池里这个端点 id 的第一条,池子里没有再读 apiKeyEnv;两样都没有时请求当场 401 不出网', async () => {
    const b = await assemble()
    await setEndpoints(b, [endpoint('keyed'), endpoint('keyless', { apiKeyEnv: undefined })])
    await endpointsClient(b).queries.endpoints({})
    expect((await send(b, 'keyed', 'keyed-m')).authorization).toBe('Bearer sk-from-env')
    const before = b.providers.get('default', 'keyed')
    await b.credentials.of('default').add({ providerId: 'keyed', secret: 'sk-from-pool' })
    for (let i = 0; i < 200 && b.providers.get('default', 'keyed') === before; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect((await send(b, 'keyed', 'keyed-m')).authorization).toBe('Bearer sk-from-pool')
    const sent = requests.length
    await expect(send(b, 'keyless', 'keyless-m')).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
    expect(requests.length).toBe(sent)
  })
})

describe('openai-compatible 扩展:只填名字、地址、钥匙', () => {
  it('add 生成 custom- 开头的 id、地址去掉收尾斜杠;加了这个 id 的钥匙之后模型列表从 <地址>/models 自己拉回来(滤掉嵌入);update 改名改地址、改了地址重拉;remove 注销;卡片上不给换服务地址(地址是端点自己的)', async () => {
    vi.stubEnv('ONETHING_NEXT_DEEPSEEK_KEY', '')
    vi.stubEnv(MODEL_LISTS_ENV, '')
    const listed: string[] = []
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
      listed.push(`${url} ${headers.get('authorization') ?? ''}`)
      const ids = url.startsWith('http://vllm.test/') ? [{ id: 'qwen3-32b', max_model_len: 32_768 }, { id: 'bge-m3' }] : [{ id: 'llama-moved' }]
      return new Response(JSON.stringify({ object: 'list', data: ids }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const b = await assemble(true)
    const api = endpointsClient(b)
    const client = new Client(new Transport({ baseUrl: b.address()!.baseUrl, token: b.address()!.token, fetch: backendFetch }))
    const models = client.of(modelsContract)
    const card = await api.commands.add({ name: '  本机 vLLM ', baseUrl: 'http://vllm.test/v1/' })
    expect(card).toEqual({ id: expect.stringMatching(/^custom-[0-9a-f]{8}$/), name: '本机 vLLM', baseUrl: 'http://vllm.test/v1', thinkingWire: 'none', models: [], problem: null })
    expect((await models.queries.list({ providerId: card.id })).providers[0]).toMatchObject({ name: '本机 vLLM', enabled: true })
    expect((await client.of(providerOptionsContract).queries.list({})).providers.find((one) => one.providerId === card.id)).toEqual({ providerId: card.id, enabled: true, baseUrl: null })
    await b.credentials.of('default').add({ providerId: card.id, secret: 'sk-vllm' })
    const ids = async (): Promise<string[]> => (await models.queries.list({ providerId: card.id })).models.map((model) => model.id)
    for (let i = 0; i < 400 && (await ids()).length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await ids()).toEqual(['qwen3-32b'])
    expect((await models.queries.list({ providerId: card.id })).models[0]).toMatchObject({ contextWindow: 32_768, estimated: ['maxOutputTokens', 'price'] })
    expect(listed).toEqual(['http://vllm.test/v1/models Bearer sk-vllm'])
    expect(await api.commands.update({ id: card.id, name: '挪了的', baseUrl: 'https://moved.test/v1' })).toMatchObject({ name: '挪了的', baseUrl: 'https://moved.test/v1' })
    for (let i = 0; i < 400 && (await ids())[0] !== 'llama-moved'; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await ids()).toEqual(['llama-moved'])
    expect(listed.at(-1)).toBe('https://moved.test/v1/models Bearer sk-vllm')
    expect((await models.queries.list({ providerId: card.id })).models[0].thinking).toMatchObject({ levels: ['off'], default: 'off' })
    expect(await api.commands.update({ id: card.id, thinkingWire: 'chat_template_kwargs' })).toMatchObject({ name: '挪了的', thinkingWire: 'chat_template_kwargs' })
    for (let i = 0; i < 400 && (await models.queries.list({ providerId: card.id })).models[0]?.thinking.levels.length !== 2; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect((await models.queries.list({ providerId: card.id })).models.map((model) => [model.id, model.thinking.levels, model.thinking.default])).toEqual([['llama-moved', ['off', 'high'], 'high']])
    expect((await api.commands.add({ name: '豆包', baseUrl: 'https://ark.test/api/v3', thinkingWire: 'thinking_type' })).thinkingWire).toBe('thinking_type')
    await expect(api.commands.update({ id: card.id, name: '  ' })).rejects.toMatchObject({ code: 'NAME_EMPTY' })
    await expect(api.commands.add({ name: 'x', baseUrl: 'ftp://x.test' })).rejects.toMatchObject({ code: 'BASE_URL_INVALID' })
    await expect(api.commands.update({ id: 'custom-00000000', name: 'x' })).rejects.toMatchObject({ code: 'ENDPOINT_NOT_FOUND' })
    await expect(client.of(providerOptionsContract).commands.setBaseUrl({ providerId: card.id, baseUrl: 'https://elsewhere.test/v1' })).rejects.toMatchObject({ code: 'BASE_URL_FIXED' })
    expect(await api.commands.remove({ id: card.id })).toEqual({ id: card.id })
    expect(b.providers.has('default', card.id)).toBe(false)
    expect((await api.queries.endpoints({})).endpoints.map((one) => one.name)).toEqual(['豆包'])
    await expect(api.commands.remove({ id: card.id })).rejects.toMatchObject({ code: 'ENDPOINT_NOT_FOUND' })
  })
})

describe('CompatibleEndpointProvider 读思考', () => {
  it('思考字先读 reasoning_content,没有再读 reasoning(vLLM 新版把字段改名成 reasoning)', async () => {
    const chunks = [{ delta: { reasoning: '先想' } }, { delta: { reasoning_content: '再想' } }, { delta: { content: '答' } }]
    const provider = new CompatibleEndpointProvider({ id: 'vllm', name: 'vLLM', baseUrl: 'http://vllm.test/v1', apiKeyEnv: null, thinkingWire: 'chat_template_kwargs', models: [] }, 'k', async () => new Response(`${chunks.map((choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`).join('')}data: [DONE]\n\n`, { status: 200 }))
    const events: string[] = []
    await provider.streamTurn({ modelId: 'qwen3-32b', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, {
      partStart: (index, kind) => { events.push(`start ${index} ${kind}`) },
      chunk: (index, text) => { events.push(`chunk ${index} ${text}`) },
      partEnd: (index, text) => { events.push(`end ${index} ${text}`) },
    })
    expect(events).toEqual(['start 0 reasoning', 'chunk 0 先想', 'chunk 0 再想', 'end 0 先想再想', 'start 1 text', 'chunk 1 答', 'end 1 答'])
  })
})
