import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { DEEPSEEK_API_KEY_ENV, deepseekExtension } from '../deepseek-extension.js'

let root: string
let backend: Backend | null = null
const authorizations: Array<string | null> = []
const requestedModels: Array<string | null> = []
const SERVED_MODELS = ['deepseek-flash', 'deepseek-v4-pro']
const REASONING_NOT_PASSED_BACK = 'The `reasoning_content` in the thinking mode must be passed back to the API.'

interface WireMessage {
  readonly role: string
  readonly content?: unknown
  readonly reasoning_content?: unknown
  readonly tool_calls?: readonly unknown[]
}

interface WireBody {
  readonly model?: string
  readonly messages: readonly WireMessage[]
  readonly tools?: readonly unknown[]
  readonly thinking?: { readonly type?: string }
}

const EMPTY_ASSISTANT = 'Invalid assistant message: content or tool_calls must be set'

const deepseek = { toolLoop: false, parallel: false, failFollowUpOnce: false, cutFollowUpOnce: false, bodies: [] as WireBody[], rejected: [] as string[], calls: 0 }

const cutAfter = (frames: readonly unknown[]): Response => {
  const encoder = new TextEncoder()
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent < frames.length) controller.enqueue(encoder.encode(`data: ${JSON.stringify(frames[sent++])}\n\n`))
      else controller.error(new TypeError('terminated'))
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

const sse = (frames: readonly unknown[]): Response => new Response(`${frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('')}data: [DONE]\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } })
const delta = (fields: Record<string, unknown>, finish: string | null = null) => ({ choices: [{ index: 0, delta: fields, finish_reason: finish }] })
const refusal = (message: string): Response => new Response(JSON.stringify({ error: { message, type: 'invalid_request_error', param: null, code: 'invalid_request_error' } }), { status: 400, headers: { 'content-type': 'application/json' } })

function answer(body: WireBody): Response {
  const model = body.model ?? null
  requestedModels.push(model)
  if (model !== null && !SERVED_MODELS.includes(model)) return refusal('Model Not Exist')
  const thinks = body.thinking?.type !== 'disabled'
  const withTools = (body.tools?.length ?? 0) > 0
  const unpaired = body.messages.some((message) => message.role === 'assistant' && (message.tool_calls?.length ?? 0) > 0 && typeof message.reasoning_content !== 'string')
  const followUp = body.messages.at(-1)?.role === 'tool'
  const empty = body.messages.some((message) => message.role === 'assistant' && (message.content === null || message.content === undefined || message.content === '') && (message.tool_calls?.length ?? 0) === 0)
  if (empty) {
    deepseek.rejected.push('empty')
    return refusal(EMPTY_ASSISTANT)
  }
  if (followUp && deepseek.cutFollowUpOnce) {
    deepseek.cutFollowUpOnce = false
    return cutAfter([delta({ reasoning_content: '想到一半' })])
  }
  if (followUp && deepseek.failFollowUpOnce) {
    deepseek.failFollowUpOnce = false
    deepseek.rejected.push('simulated')
    return refusal(REASONING_NOT_PASSED_BACK)
  }
  if (thinks && withTools && unpaired) {
    deepseek.rejected.push('strict')
    return refusal(REASONING_NOT_PASSED_BACK)
  }
  if (!deepseek.toolLoop) return sse([delta({ content: 'ok' })])
  if (followUp) return sse([delta({ reasoning_content: '读到了' }), delta({ content: 'a 等于 1' }, 'stop')])
  deepseek.calls += 1
  const call = { index: 0, id: `call_${deepseek.calls}`, type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: 'a.txt' }) } }
  if (deepseek.parallel) {
    const second = { index: 1, id: `call_${deepseek.calls}_b`, type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: 'b.txt' }) } }
    return sse([delta({ reasoning_content: '两份一起读' }), delta({ tool_calls: [call] }), delta({ tool_calls: [second] }), delta({}, 'tool_calls')])
  }
  return sse([delta({ reasoning_content: '先读一下 a.txt' }), delta({ tool_calls: [call] }), delta({}, 'tool_calls')])
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-deepseek-ext-'))
  authorizations.length = 0
  requestedModels.length = 0
  Object.assign(deepseek, { toolLoop: false, parallel: false, failFollowUpOnce: false, cutFollowUpOnce: false, bodies: [], rejected: [], calls: 0 })
  vi.stubEnv(DEEPSEEK_API_KEY_ENV, 'sk-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    authorizations.push(headers.get('authorization'))
    const body = JSON.parse(String(init?.body ?? '{"messages":[]}')) as WireBody
    deepseek.bodies.push(body)
    return answer(body)
  })
})
afterEach(async () => {
  await backend?.dispose()
  backend = null
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fs.rm(root, { recursive: true, force: true })
})

const storeRoot = () => path.join(root, 'store')

async function assemble(): Promise<Backend> {
  backend = await assembleBackend({ storeRoot: storeRoot(), extensions: [deepseekExtension], defaults: { providerId: 'deepseek', modelId: 'deepseek-flash' }, http: false })
  return backend
}

async function authorizationOfNextRequest(b: Backend): Promise<string | null> {
  const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
  await b.providers.get('default', 'deepseek').streamTurn({ modelId: 'deepseek-flash', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sink)
  return authorizations.at(-1) ?? null
}

async function waitForNewInstance(b: Backend, before: unknown): Promise<void> {
  for (let i = 0; i < 200 && b.providers.get('default', 'deepseek') === before; i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(b.providers.get('default', 'deepseek')).not.toBe(before)
}

describe('deepseek 扩展的钥匙', () => {
  it('池子里没有这家的钥匙时回落环境变量;池子里有时用第一条没停用的,环境变量不管', async () => {
    expect(await authorizationOfNextRequest(await assemble())).toBe('Bearer sk-from-env')
    await backend!.dispose()
    backend = null
    const entry = (id: string, secret: string, disabled: boolean) => ({ id, providerId: 'deepseek', kind: 'apiKey', secret, addedAt: 1, disabled })
    await fs.writeFile(path.join(storeRoot(), 'credentials.json'), JSON.stringify({
      version: 1, encryption: 'none',
      entries: [entry('a', 'sk-pool-disabled', true), entry('b', 'sk-pool-first', false), entry('c', 'sk-pool-second', false), { ...entry('d', 'sk-other-vendor', false), providerId: 'other' }],
    }))
    expect(await authorizationOfNextRequest(await assemble())).toBe('Bearer sk-pool-first')
  })

  it('credentials add 之后用新钥匙重建实例、重新登记(请求头里是新钥匙);删掉或停用后回落环境变量', async () => {
    const b = await assemble()
    const original = b.providers.get('default', 'deepseek')
    expect(await authorizationOfNextRequest(b)).toBe('Bearer sk-from-env')
    const card = await b.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-added-later' })
    await waitForNewInstance(b, original)
    expect(await authorizationOfNextRequest(b)).toBe('Bearer sk-added-later')
    expect(b.providers.originOf('default', 'deepseek')).toBe('ext:deepseek')
    const pooled = b.providers.get('default', 'deepseek')
    await b.credentials.of('default').setDisabled(card.id, true)
    await waitForNewInstance(b, pooled)
    expect(await authorizationOfNextRequest(b)).toBe('Bearer sk-from-env')
    const fallback = b.providers.get('default', 'deepseek')
    await b.credentials.of('default').setDisabled(card.id, false)
    await waitForNewInstance(b, fallback)
    expect(await authorizationOfNextRequest(b)).toBe('Bearer sk-added-later')
    const restored = b.providers.get('default', 'deepseek')
    await b.credentials.of('default').remove(card.id)
    await waitForNewInstance(b, restored)
    expect(await authorizationOfNextRequest(b)).toBe('Bearer sk-from-env')
  })
})

describe('会话记着已下线的型号', () => {
  it('没挑过模型的会话走缺省的 deepseek-flash,照常答;记着 deepseek-chat 的会话厂商答 400 Model Not Exist:这一轮收场 failed,错误是一句人话(这个模型已经不能用了、请换一个模型),厂商原话留在 request/error 里,会话的模型不动', async () => {
    const b = await assemble()
    expect(b.models.info('default', 'deepseek', 'deepseek-flash')).not.toBeNull()
    const fresh = await b.sessions.create({})
    await fresh.send({ text: '你好' })
    await fresh.idle()
    expect(requestedModels.at(-1)).toBe('deepseek-flash')
    expect((await b.sessions.readLedger(fresh.id)).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })

    const stale = await b.sessions.create({})
    await stale.appendMeta({ type: 'session/model-changed', data: { providerId: 'deepseek', modelId: 'deepseek-chat' } })
    await stale.send({ text: '还在吗' })
    await stale.idle()
    expect(requestedModels.at(-1)).toBe('deepseek-chat')
    const ledger = await b.sessions.readLedger(stale.id)
    expect(ledger.find((record) => record.type === 'request/error')).toMatchObject({ data: { error: { name: 'ProviderHttpError', status: 400, message: expect.stringContaining('Model Not Exist') } } })
    expect(ledger.at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'failed', error: { name: 'ModelUnavailableError', message: 'deepseek-chat 这个模型已经不能用了:DeepSeek 说没有这个模型,多半是下线了。请换一个模型再发,输入框旁的模型选择器就能换。' } } })
    expect(stale.fold().meta).toMatchObject({ settings: { model: { value: { providerId: 'deepseek', modelId: 'deepseek-chat' } } } })
    expect(ledger.some((record) => record.type === 'session/configured')).toBe(false)
  })
})

describe('思考模式下的工具循环(假 DeepSeek 照真接口查:带工具的请求里,带工具调用的助手消息没带 reasoning_content 就答 400)', () => {
  const toolCallMessages = (body: WireBody | undefined) => (body?.messages ?? []).filter((message) => message.role === 'assistant' && (message.tool_calls?.length ?? 0) > 0)

  it('先想、调工具、再请求:工具结果回来后的那一发带回这一轮的思考,一轮跑通;出过「must be passed back」那个 400 的一轮点重试能接着跑通,上一轮的思考是从账本里读出来带回去的', async () => {
    deepseek.toolLoop = true
    const workdir = path.join(root, 'work')
    await fs.mkdir(workdir)
    await fs.writeFile(path.join(workdir, 'a.txt'), 'const a = 1')
    const b = await assemble()
    const session = await b.sessions.create({ workdir })

    await session.send({ text: '读一下 a.txt' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(deepseek.rejected).toEqual([])
    expect(toolCallMessages(deepseek.bodies.at(-1)).map((message) => message.reasoning_content)).toEqual(['先读一下 a.txt'])

    deepseek.failFollowUpOnce = true
    await session.send({ text: '再读一遍' })
    expect((await session.idle())?.outcome).toBe('failed')
    expect((await b.sessions.readLedger(session.id)).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'failed', error: { message: expect.stringContaining('must be passed back') } } })

    const bodiesBefore = deepseek.bodies.length
    const failedTurn = session.fold().messages.filter((message) => message.role === 'user').at(-1)!
    const retried = await session.retry(failedTurn.id)
    expect((await session.idle(retried.branchId))?.outcome).toBe('completed')
    const retryBodies = deepseek.bodies.slice(bodiesBefore)
    expect(retryBodies).toHaveLength(2)
    expect(toolCallMessages(retryBodies[0]).map((message) => message.reasoning_content)).toEqual(['先读一下 a.txt'])
    expect(toolCallMessages(retryBodies[1]).map((message) => message.reasoning_content)).toEqual(['先读一下 a.txt', '先读一下 a.txt'])
    expect(deepseek.rejected).toEqual(['simulated'])
  })

  it('一次请求里同时调了两个工具:工具结果回来后的那一发只有一条助手消息、带着两个调用与这一轮的思考,一轮跑通', async () => {
    deepseek.toolLoop = true
    deepseek.parallel = true
    const workdir = path.join(root, 'work')
    await fs.mkdir(workdir)
    await fs.writeFile(path.join(workdir, 'a.txt'), 'const a = 1')
    await fs.writeFile(path.join(workdir, 'b.txt'), 'const b = 2')
    const b = await assemble()
    const session = await b.sessions.create({ workdir })

    await session.send({ text: '两份一起读' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(deepseek.rejected).toEqual([])
    const followUp = toolCallMessages(deepseek.bodies.at(-1))
    expect(followUp).toHaveLength(1)
    expect(followUp[0].tool_calls).toHaveLength(2)
    expect(followUp[0].reasoning_content).toBe('两份一起读')
  })

  it('工具结果回来后的那一发只想了一半连接就断了(只留下一段思考):接着发下一句,历史里没有那条既没正文也没工具调用的助手消息,厂商不答「content or tool_calls must be set」,一轮跑通', async () => {
    deepseek.toolLoop = true
    const workdir = path.join(root, 'work')
    await fs.mkdir(workdir)
    await fs.writeFile(path.join(workdir, 'a.txt'), 'const a = 1')
    const b = await assemble()
    const session = await b.sessions.create({ workdir })

    deepseek.cutFollowUpOnce = true
    await session.send({ text: '读一下 a.txt' })
    expect((await session.idle())?.outcome).toBe('failed')
    expect((await b.sessions.readLedger(session.id)).some((record) => record.type === 'part/end' && record.data.kind === 'reasoning' && record.data.content === '想到一半')).toBe(true)

    await session.send({ text: 'continue' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(deepseek.rejected).toEqual([])
  })
})
