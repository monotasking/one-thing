import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { ZHIPU_API_KEY_ENV, zhipuExtension } from '../zhipu-extension.js'

interface Seen {
  readonly url: string
  readonly authorization: string | null
}

let root: string
let backend: Backend | null = null
const seen: Seen[] = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-zhipu-ext-'))
  seen.length = 0
  vi.stubEnv(ZHIPU_API_KEY_ENV[0], 'sk-zhipu-from-env')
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
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [zhipuExtension], defaults: { providerId: 'zhipu', modelId: 'glm-5.3' }, http: false })
  return backend
}

async function nextRequest(b: Backend): Promise<Seen> {
  const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
  await b.providers.get('default', 'zhipu').streamTurn({ modelId: 'glm-5.3', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sink)
  return seen.at(-1)!
}

async function waitForNewInstance(b: Backend, before: unknown): Promise<void> {
  const replaced = (): boolean => b.providers.has('default', 'zhipu') && b.providers.get('default', 'zhipu') !== before
  for (let i = 0; i < 200 && !replaced(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(replaced()).toBe(true)
}

describe('zhipu 扩展', () => {
  it('池子里没有这家的钥匙时用环境变量的钥匙,缺省打按量地址', async () => {
    const request = await nextRequest(await assemble())
    expect(request.authorization).toBe('Bearer sk-zhipu-from-env')
    expect(request.url).toBe('https://open.bigmodel.cn/api/paas/v4/chat/completions')
  })

  it('设置 endpoint 一格带给界面的说法:标题与每一档的名字,登记它的服务商卡指向这一节', async () => {
    const b = await assemble()
    const schema = b.settings.describe('zhipu').schema as { properties: Record<string, { title?: string; options?: Record<string, string>; enum?: string[] }> }
    const endpoint = schema.properties.endpoint
    expect(endpoint.title).toBe('钥匙是在哪开的')
    expect(endpoint.enum).toEqual(['general', 'coding'])
    expect(Object.keys(endpoint.options ?? {})).toEqual(endpoint.enum)
    expect(b.providers.presentationOf('default', 'zhipu')).toMatchObject({ settings: 'zhipu', family: 'zhipu' })
  })

  it('设置改了 endpoint 就用新地址重建实例,下一次请求打到新地址,钥匙不变', async () => {
    const b = await assemble()
    const before = b.providers.get('default', 'zhipu')
    await b.settings.patch('zhipu', { endpoint: 'coding' }, 'default')
    await waitForNewInstance(b, before)
    const request = await nextRequest(b)
    expect(request.url).toBe('https://open.bigmodel.cn/api/coding/paas/v4/chat/completions')
    expect(request.authorization).toBe('Bearer sk-zhipu-from-env')
    expect(b.providers.originOf('default', 'zhipu')).toBe('ext:zhipu')
  })
})
