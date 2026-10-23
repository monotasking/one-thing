import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { DEEPSEEK_API_KEY_ENV, deepseekExtension } from '../deepseek-extension.js'

let root: string
let backend: Backend | null = null
const authorizations: Array<string | null> = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-deepseek-ext-'))
  authorizations.length = 0
  vi.stubEnv(DEEPSEEK_API_KEY_ENV, 'sk-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    authorizations.push(headers.get('authorization'))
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

const storeRoot = () => path.join(root, 'store')

async function assemble(): Promise<Backend> {
  backend = await assembleBackend({ storeRoot: storeRoot(), extensions: [deepseekExtension], defaults: { providerId: 'deepseek', modelId: 'deepseek-chat' }, http: false })
  return backend
}

async function authorizationOfNextRequest(b: Backend): Promise<string | null> {
  const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
  await b.providers.get('default', 'deepseek').streamTurn({ modelId: 'deepseek-chat', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sink)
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
