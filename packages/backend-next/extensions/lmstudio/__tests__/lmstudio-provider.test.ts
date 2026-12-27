import { describe, expect, it } from 'vitest'
import { LmstudioProvider } from '../lmstudio-provider.js'

const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
const answering = (body: unknown): typeof fetch => async (input, init) => {
  requests.push({ url: String(input), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {} })
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': typeof body === 'string' ? 'text/event-stream' : 'application/json' } })
}
const signal = new AbortController().signal

describe('lmstudio', () => {
  it('没有钥匙也能用;列表走它自己的接口,只列语言模型,上下文先取已加载的那一份', async () => {
    const provider = new LmstudioProvider('', answering({ models: [
      { type: 'llm', key: 'a', max_context_length: 100, loaded_instances: [{ config: { context_length: 40 } }], capabilities: { vision: true } },
      { type: 'llm', key: 'b', max_context_length: 100, loaded_instances: [], capabilities: { vision: false, reasoning: { allowed_options: ['on'] } } },
      { type: 'embedding', key: 'c' },
    ] }))
    expect(provider.keyMissing()).toBe(false)
    expect(provider.modelsInstalledByUser).toBe(true)
    const free = { input: 0, output: 0 }
    expect(await provider.listModels(signal)).toEqual([
      { id: 'a', contextWindow: 40, maxOutputTokens: 40, pricePerMillionTokens: free, inputs: { image: true, document: false }, thinking: { thinks: false } },
      { id: 'b', contextWindow: 100, maxOutputTokens: 100, pricePerMillionTokens: free, inputs: { image: false, document: false }, thinking: { thinks: true } },
    ])
    expect(requests.at(-1)!.url).toBe('http://127.0.0.1:1234/api/v1/models')
    expect(requests.at(-1)!.headers.get('authorization')).toBeNull()
  })

  it('服务没开时说清楚是谁没在运行', async () => {
    const refused: typeof fetch = async () => { throw new TypeError('fetch failed') }
    await expect(new LmstudioProvider('', refused).listModels(signal)).rejects.toThrow('LM Studio 的本机服务没在运行')
  })
})
