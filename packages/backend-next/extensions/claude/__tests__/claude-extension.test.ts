import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { ANTHROPIC_API_KEY_ENV, claudeExtension } from '../claude-extension.js'

let root: string
let backend: Backend | null = null
const apiKeys: Array<string | null> = []

const MESSAGE_EVENTS = [
  { type: 'message_start', message: { usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
  { type: 'message_stop' },
]

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-claude-ext-'))
  apiKeys.length = 0
  vi.stubEnv(ANTHROPIC_API_KEY_ENV, 'sk-ant-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    apiKeys.push(headers.get('x-api-key'))
    return new Response(MESSAGE_EVENTS.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 })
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
  backend = await assembleBackend({ storeRoot: storeRoot(), extensions: [claudeExtension], defaults: { providerId: 'claude', modelId: 'claude-haiku-5-5' }, http: false })
  return backend
}

async function apiKeyOfNextRequest(b: Backend): Promise<string | null> {
  const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
  await b.providers.get('default', 'claude').streamTurn({ modelId: 'claude-haiku-5-5', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sink)
  return apiKeys.at(-1) ?? null
}

describe('claude 扩展的钥匙', () => {
  it('池子里没有这家的钥匙时回落环境变量;池子里有时用第一条没停用的', async () => {
    expect(await apiKeyOfNextRequest(await assemble())).toBe('sk-ant-from-env')
    await backend!.dispose()
    backend = null
    await fs.writeFile(path.join(storeRoot(), 'credentials.json'), JSON.stringify({
      version: 1, encryption: 'none',
      entries: [
        { id: 'a', providerId: 'claude', kind: 'apiKey', secret: 'sk-ant-disabled', addedAt: 1, disabled: true },
        { id: 'b', providerId: 'claude', kind: 'apiKey', secret: 'sk-ant-pool', addedAt: 2 },
      ],
    }))
    expect(await apiKeyOfNextRequest(await assemble())).toBe('sk-ant-pool')
  })

  it('credentials add 之后用新钥匙重建实例(请求头 x-api-key 是新钥匙),删掉后回落环境变量', async () => {
    const b = await assemble()
    const original = b.providers.get('default', 'claude')
    const card = await b.credentials.of('default').add({ providerId: 'claude', secret: 'sk-ant-added' })
    for (let i = 0; i < 200 && b.providers.get('default', 'claude') === original; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await apiKeyOfNextRequest(b)).toBe('sk-ant-added')
    const pooled = b.providers.get('default', 'claude')
    await b.credentials.of('default').remove(card.id)
    for (let i = 0; i < 200 && b.providers.get('default', 'claude') === pooled; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await apiKeyOfNextRequest(b)).toBe('sk-ant-from-env')
  })
})
