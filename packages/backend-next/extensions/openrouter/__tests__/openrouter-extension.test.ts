import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { OPENROUTER_API_KEY_ENV, openrouterExtension } from '../openrouter-extension.js'

let root: string
let backend: Backend | null = null
const requests: Array<{ url: string; authorization: string | null; referer: string | null }> = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-openrouter-ext-'))
  requests.length = 0
  vi.stubEnv(OPENROUTER_API_KEY_ENV, 'sk-or-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    requests.push({ url: input instanceof Request ? input.url : String(input), authorization: headers.get('authorization'), referer: headers.get('http-referer') })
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

describe('openrouter 扩展的钥匙', () => {
  it('池子里没有这家的钥匙时,环境变量里的钥匙进了请求头,署名头经全局 fetch 照样带上', async () => {
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [openrouterExtension], defaults: { providerId: 'openrouter', modelId: 'openai/gpt-4o' }, http: false })
    await backend.providers.get('default', 'openrouter').streamTurn({ modelId: 'openai/gpt-4o', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })
    expect(requests).toEqual([{ url: 'https://openrouter.ai/api/v1/chat/completions', authorization: 'Bearer sk-or-from-env', referer: 'https://onething.app' }])
    expect(backend.providers.originOf('default', 'openrouter')).toBe('ext:openrouter')
  })
})
