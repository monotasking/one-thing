import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { GEMINI_API_KEY_ENV, geminiExtension } from '../gemini-extension.js'

let root: string
let backend: Backend | null = null
const seen: Array<{ url: string; apiKey: string | null }> = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-gemini-ext-'))
  seen.length = 0
  vi.stubEnv(GEMINI_API_KEY_ENV[0], 'gm-from-env')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    seen.push({ url: String(input instanceof Request ? input.url : input), apiKey: headers.get('x-goog-api-key') })
    return new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] })}\n\n`, { status: 200 })
  })
})
afterEach(async () => {
  await backend?.dispose()
  backend = null
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fs.rm(root, { recursive: true, force: true })
})

describe('gemini 扩展的钥匙', () => {
  it('池子里没有这家的钥匙时,环境变量里的钥匙进了请求的 x-goog-api-key,请求打到官方 Generative Language 端点', async () => {
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [geminiExtension], defaults: { providerId: 'gemini', modelId: 'gemini-2.5-flash' }, http: false })
    const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
    const result = await backend.providers.get('default', 'gemini').streamTurn({ modelId: 'gemini-2.5-flash', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sink)
    expect(result.finish).toBe('stop')
    expect(seen).toEqual([{ url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse', apiKey: 'gm-from-env' }])
    expect(backend.providers.originOf('default', 'gemini')).toBe('ext:gemini')
  })
})
