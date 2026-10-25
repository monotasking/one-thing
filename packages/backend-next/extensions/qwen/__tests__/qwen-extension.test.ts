import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { QWEN_API_KEY_ENV, qwenExtension } from '../qwen-extension.js'

interface Seen {
  readonly url: string
  readonly authorization: string | null
}

let root: string
let backend: Backend | null = null
const seen: Seen[] = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-qwen-ext-'))
  seen.length = 0
  vi.stubEnv(QWEN_API_KEY_ENV, 'sk-qwen-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    seen.push({ url: input instanceof Request ? input.url : String(input), authorization: headers.get('authorization') })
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

async function assemble(): Promise<Backend> {
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [qwenExtension], defaults: { providerId: 'qwen', modelId: 'qwen3.7-plus' }, http: false })
  return backend
}

async function nextRequest(b: Backend): Promise<Seen> {
  const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
  await b.providers.get('default', 'qwen').streamTurn({ modelId: 'qwen3.7-plus', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sink)
  return seen.at(-1)!
}

async function waitForNewInstance(b: Backend, before: unknown): Promise<void> {
  const replaced = (): boolean => b.providers.has('default', 'qwen') && b.providers.get('default', 'qwen') !== before
  for (let i = 0; i < 200 && !replaced(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(replaced()).toBe(true)
}

describe('qwen 扩展', () => {
  it('池子里没有这家的钥匙时用环境变量的钥匙,缺省打国内版按量', async () => {
    const request = await nextRequest(await assemble())
    expect(request.authorization).toBe('Bearer sk-qwen-from-env')
    expect(request.url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
  })

  it('设置 endpoint 一格带给界面的说法:标题与每一档的名字,登记它的服务商卡指向这一节', async () => {
    const b = await assemble()
    const schema = b.settings.describe('qwen').schema as { properties: Record<string, { title?: string; options?: Record<string, string>; enum?: string[] }> }
    const endpoint = schema.properties.endpoint
    expect(endpoint.title).toBe('钥匙是在哪开的')
    expect(endpoint.enum).toEqual(['cn', 'intl', 'coding'])
    expect(Object.keys(endpoint.options ?? {})).toEqual(endpoint.enum)
    expect(b.providers.presentationOf('default', 'qwen')).toMatchObject({ settings: 'qwen', family: 'qwen' })
  })

  it('设置改了 endpoint 就用新地址重建实例,下一次请求打到新地址,钥匙不变', async () => {
    const b = await assemble()
    const before = b.providers.get('default', 'qwen')
    await b.settings.patch('qwen', { endpoint: 'intl' }, 'default')
    await waitForNewInstance(b, before)
    const request = await nextRequest(b)
    expect(request.url).toBe('https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions')
    expect(request.authorization).toBe('Bearer sk-qwen-from-env')
    expect(b.providers.originOf('default', 'qwen')).toBe('ext:qwen')
  })
})
