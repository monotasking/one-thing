import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { OPENAI_API_KEY_ENV, openaiExtension } from '../openai-extension.js'

let root: string
let backend: Backend | null = null
const requests: Array<{ url: string; authorization: string | null }> = []

const COMPLETED = { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 }, incomplete_details: null } }

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-openai-ext-'))
  requests.length = 0
  vi.stubEnv(OPENAI_API_KEY_ENV, 'sk-openai-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    requests.push({ url: input instanceof Request ? input.url : String(input), authorization: headers.get('authorization') })
    return new Response(`event: ${COMPLETED.type}\ndata: ${JSON.stringify(COMPLETED)}\n\n`, { status: 200 })
  })
})
afterEach(async () => {
  await backend?.dispose()
  backend = null
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fs.rm(root, { recursive: true, force: true })
})

describe('openai 扩展的钥匙', () => {
  it('池子里没有这家的钥匙时,环境变量里的钥匙进了请求头', async () => {
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [openaiExtension], defaults: { providerId: 'openai', modelId: 'gpt-5.5' }, http: false })
    await backend.providers.get('default', 'openai').streamTurn({ modelId: 'gpt-5.5', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })
    expect(requests).toEqual([{ url: 'https://api.openai.com/v1/responses', authorization: 'Bearer sk-openai-from-env' }])
    expect(backend.providers.originOf('default', 'openai')).toBe('ext:openai')
  })
})
