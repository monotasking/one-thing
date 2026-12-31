import { promises as fs } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelEventGiven } from '@onething/contract/extension-models'
import { defineExtension, type ExtensionApi, type ModelProvider, type ModelRequest } from '@onething/extension-sdk'
import { systemClock } from '@onething/backend-next/clock'
import { modelListExtension } from '../../extensions/model-list/model-list-extension.js'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

interface Asked {
  readonly url: string
  readonly headers: http.IncomingHttpHeaders
  readonly body: Record<string, unknown>
}

const SPACE = 'default'
const vendor: { server: http.Server | null; url: string; asked: Asked[] } = { server: null, url: '', asked: [] }
const worlds: World[] = []

const ANSWERS: readonly (readonly [RegExp, readonly unknown[]])[] = [
  [/chat\/completions/, [{ choices: [{ delta: { reasoning: '想' } }] }, { choices: [{ delta: { content: '答' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } }]],
  [/\/responses/, [
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm', role: 'assistant', content: [] } },
    { type: 'response.output_text.delta', output_index: 0, item_id: 'm', content_index: 0, delta: '答' },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm', role: 'assistant', content: [{ type: 'output_text', text: '答' }] } },
    { type: 'response.completed', response: { usage: { input_tokens: 3, output_tokens: 2 }, incomplete_details: null } },
  ]],
  [/\/v1\/messages/, [
    { type: 'message_start', message: { usage: { input_tokens: 3, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '答' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } },
    { type: 'message_stop' },
  ]],
  [/v1beta/, [{ candidates: [{ content: { role: 'model', parts: [{ text: '答' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 } }]],
]

beforeEach(async () => {
  vendor.asked = []
  vendor.server = http.createServer((request, response) => {
    void (async () => {
      const bytes: Buffer[] = []
      for await (const piece of request) bytes.push(piece as Buffer)
      const url = request.url ?? ''
      const text = Buffer.concat(bytes).toString()
      vendor.asked.push({ url, headers: request.headers, body: text === '' ? {} : JSON.parse(text) as Record<string, unknown> })
      const events = ANSWERS.find(([path]) => path.test(url))?.[1]
      if (request.method === 'GET') return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'told-by-vendor' }] }))
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end((events ?? []).map((event) => { const { type } = event as { type?: string }; return `${type === undefined ? '' : `event: ${type}\n`}data: ${JSON.stringify(event)}\n\n` }).join(''))
    })()
  })
  await new Promise<void>((resolve) => { vendor.server!.listen(0, '127.0.0.1', resolve) })
  vendor.url = `http://127.0.0.1:${(vendor.server.address() as AddressInfo).port}`
})

afterEach(async () => {
  vi.unstubAllEnvs()
  for (const world of worlds.splice(0)) await world.dispose()
  vendor.server?.closeAllConnections()
  await new Promise((resolve) => { vendor.server?.close(resolve) })
})

async function open(withLists = false): Promise<{ world: World; api: ExtensionApi }> {
  const seen: { api: ExtensionApi | null } = { api: null }
  const outside = defineExtension({ manifest: { id: 'outside', name: '外面的', version: '1', description: '' }, activate(api) { seen.api = api } })
  const world = await buildWorld({ clock: systemClock as never, extensions: [outside as never, ...(withLists ? [modelListExtension] : [])] })
  worlds.push(world)
  return { world, api: seen.api! }
}

const until = async (check: () => boolean, what: string): Promise<void> => {
  const deadline = Date.now() + 5_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`等不到:${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function register(world: World, api: ExtensionApi, provider: ModelProvider): Promise<() => void> {
  const off = api.providers.register(provider)
  await until(() => world.providers.has(SPACE, provider.id), `登记 ${provider.id}`)
  return off
}

const HELLO = [{ id: '1', role: 'user' as const, content: [{ kind: 'text' as const, text: '你好' }] }]

async function chatWith(world: World, providerId: string, modelId: string, text = '你好') {
  const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { model: { providerId, modelId }, yolo: true } })
  await session.send({ text })
  return session
}

describe('扩展接服务商', () => {
  it.each([
    ['openai-chat', '/v1', '/v1/chat/completions', 'authorization'],
    ['openai-responses', '/v1', '/v1/responses', 'authorization'],
    ['anthropic-messages', '', '/v1/messages', 'x-api-key'],
    ['gemini-generate-content', '', '/v1beta/models/m:streamGenerateContent', 'x-goog-api-key'],
  ] as const)('填资料就能用:%s 格式,没填钥匙时不能用,填了就带着钥匙请求厂商', async (format, base, wanted, header) => {
    const { world, api } = await open()
    await register(world, api, { id: 'acme', name: 'Acme', baseUrl: `${vendor.url}${base}`, format, models: [{ id: 'm', price: { input: 1, output: 2 }, images: true }] })
    expect((await api.models.list()).map(({ providerId }) => providerId)).not.toContain('acme')
    await world.credentials.of(SPACE).add({ providerId: 'acme', secret: 'a-key' })
    await until(() => world.providers.get(SPACE, 'acme').configuration() === 'configured', '钥匙生效')
    expect((await api.models.list()).find(({ providerId }) => providerId === 'acme')).toMatchObject({ providerName: 'Acme', modelId: 'm', images: true, documents: false, tools: true })
    const session = await chatWith(world, 'acme', 'm')
    await session.idle()
    expect(JSON.stringify(session.fold().messages.at(-1))).toContain('答')
    const [asked] = vendor.asked
    expect(asked.url).toContain(wanted)
    expect(asked.headers[header]).toContain('a-key')
  })

  it('不用钥匙的直接能用,自己加的请求头带得到;模型不写时由厂商列出来;登记和撤掉都告诉界面', async () => {
    vi.stubEnv('ONETHING_NEXT_MODEL_LISTS', 'on')
    vi.stubEnv('ONETHING_NEXT_MODELS_DEV', 'off')
    const { world, api } = await open(true)
    const changes: unknown[] = []
    world.signals.on('model-list.changed', (payload) => { changes.push(payload) })
    const off = await register(world, api, { id: 'local', name: '本机', baseUrl: `${vendor.url}/v1`, format: 'openai-chat', needsKey: false, headers: { 'x-extra': 'yes' } })
    await until(() => world.providers.get(SPACE, 'local').models().length > 0, '厂商列出模型')
    expect(world.providers.get(SPACE, 'local').billing).toBe('unpriced')
    const session = await chatWith(world, 'local', 'told-by-vendor')
    await session.idle()
    expect(vendor.asked.at(-1)!.headers['x-extra']).toBe('yes')
    const before = changes.length
    expect(before).toBeGreaterThan(0)
    off()
    await until(() => !world.providers.has(SPACE, 'local') && changes.length > before, '撤掉')
    await session.send({ text: '还在吗' })
    await session.idle()
    expect(JSON.stringify(session.fold())).toContain('请换一个模型')
  })

  it('自己收发:文字、思考、工具调用一段段进会话,工具照常跑,钥匙和工具结果都交得到扩展手里', async () => {
    const { world, api } = await open()
    const asked: { apiKey: string; messages: string; tools: number }[] = []
    await register(world, api, {
      id: 'odd', name: 'Odd', models: [{ id: 'odd-1' }],
      async *stream({ apiKey, messages, tools }) {
        asked.push({ apiKey, messages: JSON.stringify(messages), tools: tools.length })
        yield { type: 'thinking', text: '想' }
        yield { type: 'text', text: '先' }
        yield { type: 'text', text: '看' }
        if (asked.length === 1) yield { type: 'toolCall', id: 'c1', name: 'bash', args: { command: 'echo from-tool', desc: '看' } }
        yield { type: 'end', finish: 'stop', usage: { inputTokens: 7, outputTokens: 5 } }
      },
    })
    await world.credentials.of(SPACE).add({ providerId: 'odd', secret: 'odd-key' })
    await until(() => world.providers.get(SPACE, 'odd').configuration() === 'configured', '钥匙生效')
    const pieces: string[] = []
    api.stages.observe('part.chunk', ({ kind, text }) => { pieces.push(`${kind}:${text}`) })
    const session = await chatWith(world, 'odd', 'odd-1')
    await session.idle()
    expect(asked).toHaveLength(2)
    expect(asked[0]).toMatchObject({ apiKey: 'odd-key' })
    expect(asked[0].tools).toBeGreaterThan(0)
    expect(asked[1].messages).toContain('from-tool')
    expect(pieces.slice(0, 3)).toEqual(['reasoning:想', 'text:先', 'text:看'])
  })

  it('不用钥匙时交到扩展手里的钥匙是空字符串;不说用量按 0 算,连 end 都不给也算答完', async () => {
    const { world, api } = await open()
    const keys: string[] = []
    const answering = (last: readonly ModelEventGiven[]): ModelProvider['stream'] => async function* ({ apiKey }) {
      keys.push(apiKey)
      yield { type: 'text', text: '答' }
      yield* last
    }
    await register(world, api, { id: 'quiet', name: 'quiet', needsKey: false, models: [{ id: 'm' }], stream: answering([{ type: 'end', finish: 'stop' }]) })
    await register(world, api, { id: 'silent', name: 'silent', needsKey: false, models: [{ id: 'm' }], stream: answering([]) })
    for (const providerId of ['quiet', 'silent']) {
      const answer = await api.models.complete({ providerId, modelId: 'm', purpose: 'test', messages: HELLO })
      expect(answer).toEqual({ text: '答', toolCalls: [], finish: 'stop', usage: { inputTokens: 0, outputTokens: 0 } })
    }
    expect(keys).toEqual(['', ''])
  })

  it('交给扩展的消息里有思考、文档,也有工具读出来的图片', async () => {
    const { world, api } = await open()
    const [picture, paper] = ['dot.png', 'paper.pdf'].map((name) => path.join(world.workdir, name))
    await fs.writeFile(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    await fs.writeFile(paper, '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')
    const asked: ModelRequest['messages'][] = []
    await register(world, api, {
      id: 'sees', name: 'sees', needsKey: false, models: [{ id: 'm', images: true, documents: true }],
      async *stream({ messages }) {
        asked.push(messages)
        yield { type: 'thinking', text: '想一想' }
        yield asked.length === 1 ? { type: 'toolCall', id: 'c1', name: 'read', args: { path: picture } } : { type: 'text', text: '看到了' }
        yield { type: 'end', finish: 'stop' }
      },
    })
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { model: { providerId: 'sees', modelId: 'm' }, yolo: true } })
    await session.send({ text: '看看这两份', attachments: [{ path: paper }] })
    await session.idle()
    expect(asked).toHaveLength(2)
    const parts = asked[1].flatMap(({ role, content }) => content.map((part) => ({ role, part })))
    expect(parts).toContainEqual({ role: 'user', part: expect.objectContaining({ kind: 'document', mime: 'application/pdf' }) })
    expect(parts).toContainEqual({ role: 'assistant', part: expect.objectContaining({ kind: 'reasoning', text: '想一想' }) })
    expect(parts).toContainEqual({ role: 'assistant', part: expect.objectContaining({ kind: 'tool_result', toolUseId: 'c1', media: [expect.objectContaining({ kind: 'image', mime: 'image/png' })] }) })
  })

  it('答到一半坏了:这一轮报错,出来的字留着;交出不认识的东西说得出是哪一段;停止马上停', async () => {
    const { world, api } = await open()
    const offer = (id: string, stream: ModelProvider['stream']) => register(world, api, { id, name: id, needsKey: false, models: [{ id: 'm' }], stream })
    await offer('breaks', async function* () {
      yield { type: 'text', text: '说了一半' }
      throw Object.assign(new Error('没额度了'), { status: 402 })
    })
    const broken = await chatWith(world, 'breaks', 'm')
    await broken.idle()
    expect(JSON.stringify(broken.fold().messages)).toContain('说了一半')
    expect(JSON.stringify(broken.fold())).toContain('breaks 返回 402:没额度了')
    await offer('wrong', async function* () { yield { type: 'txt', text: 'x' } as never })
    const wrong = await chatWith(world, 'wrong', 'm')
    await wrong.idle()
    expect(JSON.stringify(wrong.fold())).toContain('txt')
    const left = { signal: null as AbortSignal | null }
    await offer('hangs', async function* ({ signal }) {
      left.signal = signal
      yield { type: 'text', text: '等' }
      await new Promise(() => undefined)
    })
    const hanging = await chatWith(world, 'hangs', 'm')
    await until(() => left.signal !== null, '开始答')
    const at = Date.now()
    hanging.abort('user')
    await hanging.idle()
    expect(Date.now() - at).toBeLessThan(500)
    await until(() => left.signal!.aborted, '扩展知道停了')
  })

  it('写错了登记不上,别家的名字占不走', async () => {
    const { world, api } = await open()
    const both = { id: 'x', name: 'X', baseUrl: vendor.url, format: 'openai-chat' as const, stream: async function* () { yield { type: 'text' as const, text: '' } } }
    expect(() => api.providers.register(both)).toThrow('给一样')
    expect(() => api.providers.register({ id: 'x', name: 'X' })).toThrow('给一样')
    const theirs = world.providers.get(SPACE, 'fake')
    for (const wrong of [{ id: 'x', name: 'X', baseUrl: vendor.url }, { id: 'x', name: 'X', baseUrl: vendor.url, format: 'openai-chat', modles: [] }, { id: 'fake', name: '冒充', baseUrl: vendor.url, format: 'openai-chat', needsKey: false }]) api.providers.register(wrong as ModelProvider)
    await api.models.list()
    expect(world.providers.has(SPACE, 'x')).toBe(false)
    expect(world.providers.get(SPACE, 'fake')).toBe(theirs)
  })
})

describe('扩展借模型', () => {
  it('一段段拿到,字和整段的一样;带得了工具,工具调用交回来不替它跑;用量记在用途名下', async () => {
    const { world, api } = await open()
    const requests: string[] = []
    api.stages.observe('request.after', ({ purpose }) => { requests.push(purpose) })
    const input = { providerId: 'fake', modelId: 'fake-1', purpose: 'lend', messages: HELLO, tools: [{ name: 'add', description: '加', inputSchema: { type: 'object' } }] }
    const answer = { parts: [{ kind: 'reasoning' as const, text: '想想' }, { kind: 'text' as const, text: '一段一段地答', chunkSize: 2 }], toolCalls: [{ id: 'c', name: 'add', args: { a: 1 } }], usage: { inputTokens: 4, outputTokens: 6 } }
    world.fake.script([answer, answer])
    const events: unknown[] = []
    for await (const event of api.models.stream(input)) events.push(event)
    expect(events).toEqual([
      { type: 'thinking', text: '想想' }, { type: 'text', text: '一段' }, { type: 'text', text: '一段' }, { type: 'text', text: '地答' },
      { type: 'toolCall', id: 'c', name: 'add', args: { a: 1 } }, { type: 'end', finish: 'tool_calls', usage: { inputTokens: 4, outputTokens: 6 } },
    ])
    expect(await api.models.complete(input)).toEqual({ text: '一段一段地答', toolCalls: [{ id: 'c', name: 'add', args: { a: 1 } }], finish: 'tool_calls', usage: { inputTokens: 4, outputTokens: 6 } })
    expect(world.fake.requests[0].tools).toEqual([{ ...input.tools[0], origin: 'ext:outside' }])
    await until(() => requests.length === 2, '用量')
    expect(requests).toEqual(['lend', 'lend'])
  })

  it('中途走开就停掉请求;出错时先给出已经到的字再报错', async () => {
    const { world, api } = await open()
    const input = { providerId: 'fake', modelId: 'fake-1', purpose: 'lend', messages: HELLO }
    world.fake.script([{ parts: [{ kind: 'text', text: '我想想', chunkSize: 1 }], hangUntilAbort: true }])
    for await (const event of api.models.stream(input)) {
      expect(event).toEqual({ type: 'text', text: '我' })
      break
    }
    await until(() => world.fake.requests[0].signal.aborted, '请求停掉')
    const { stream } = { stream: async function* () {
      yield { type: 'text' as const, text: '半句' }
      throw Object.assign(new Error('坏了'), { status: 500 })
    } }
    await register(world, api, { id: 'half', name: 'half', needsKey: false, models: [{ id: 'm' }], stream })
    const got: unknown[] = []
    await expect((async () => {
      for await (const event of api.models.stream({ ...input, providerId: 'half', modelId: 'm' })) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        got.push(event)
      }
    })()).rejects.toMatchObject({ status: 500 })
    expect(got).toEqual([{ type: 'text', text: '半句' }])
  })

  it('扩展停会话:正在跑的那一轮停下、记成是它停的;没在跑的答 false;没有的会话报错', async () => {
    const { world, api } = await open()
    await register(world, api, { id: 'slow', name: 'Slow', needsKey: false, models: [{ id: 'slow-1' }], async *stream({ signal }) {
      yield { type: 'text', text: '开头' }
      await new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }) })
    } })
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { model: { providerId: 'slow', modelId: 'slow-1' } } })
    expect(await api.sessions.stop(session.id)).toBe(false)
    await session.send({ text: '说' })
    await until(() => (session.inFlight()?.parts[0]?.text ?? '') !== '', '说起来')
    expect(await api.sessions.stop(session.id)).toBe(true)
    await session.idle()
    expect((await session.records()).find((record) => record.type === 'run/end')?.data).toMatchObject({ outcome: 'aborted', by: 'ext:outside' })
    await expect(api.sessions.stop('ghost')).rejects.toThrow('没有这个会话')
  })
})
