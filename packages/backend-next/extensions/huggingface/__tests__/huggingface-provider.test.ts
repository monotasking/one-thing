import { describe, expect, it } from 'vitest'
import { HuggingfaceProvider } from '../huggingface-provider.js'

const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
const answering = (body: unknown): typeof fetch => async (input, init) => {
  requests.push({ url: String(input), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {} })
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': typeof body === 'string' ? 'text/event-stream' : 'application/json' } })
}
const signal = new AbortController().signal
const sse = (delta: object): string => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`
const silent = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
const ask = (modelId: string, thinking?: string) => ({ modelId, system: '', messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }], tools: [], params: thinking === undefined ? {} : { thinking }, signal }) as never

describe('huggingface', () => {
  it('思考档位写成这家认的字段', async () => {
    const provider = new HuggingfaceProvider('k', answering(sse({ content: 'ok' })))
    await provider.streamTurn(ask('zai-org/GLM-5.3', 'max'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ reasoning_effort: 'max' })
    await provider.streamTurn(ask('Qwen/Qwen3.8-27B', 'off'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ reasoning_effort: 'none' })
  })

  it('思考增量进思考块,正文进正文块', async () => {
    const parts: string[] = []
    const kinds: string[] = []
    await new HuggingfaceProvider('k', answering(sse({ reasoning: '想', content: 'ok' }))).streamTurn(ask('zai-org/GLM-5.3'), { partStart: (index, kind) => { kinds[index] = kind }, chunk: () => {}, partEnd: (index, text) => { parts.push(`${kinds[index]}:${text}`) } })
    expect(parts).toEqual(['reasoning:想', 'text:ok'])
  })

  it('模型列表只留聊天模型,带上列表里给的资料', async () => {
    expect(await new HuggingfaceProvider('k', answering({ data: [{ id: 'o/m', architecture: { input_modalities: ['text', 'image'] }, providers: [{ status: 'live', supports_tools: true, context_length: 900 }, { status: 'live', supports_tools: true, context_length: 500 }, { status: 'live', supports_tools: false, context_length: 10 }] }] })).listModels(signal)).toEqual([{ id: 'o/m', contextWindow: 500, inputs: { image: true, document: false } }])
  })
})
