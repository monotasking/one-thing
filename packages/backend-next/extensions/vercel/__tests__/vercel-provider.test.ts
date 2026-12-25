import { describe, expect, it } from 'vitest'
import { VercelProvider } from '../vercel-provider.js'

const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
const answering = (body: unknown): typeof fetch => async (input, init) => {
  requests.push({ url: String(input), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {} })
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': typeof body === 'string' ? 'text/event-stream' : 'application/json' } })
}
const signal = new AbortController().signal
const sse = (delta: object): string => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`
const silent = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
const ask = (modelId: string, thinking?: string) => ({ modelId, system: '', messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }], tools: [], params: thinking === undefined ? {} : { thinking }, signal }) as never

describe('vercel', () => {
  it('思考档位写成这家认的字段', async () => {
    const provider = new VercelProvider('k', answering(sse({ content: 'ok' })))
    await provider.streamTurn(ask('anthropic/claude-opus-5.6', 'high'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ reasoning: { effort: 'high' }, providerOptions: { gateway: { caching: 'auto' } } })
    await provider.streamTurn(ask('x', 'off'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ reasoning: { enabled: false } })
  })

  it('思考增量进思考块,正文进正文块', async () => {
    const parts: string[] = []
    const kinds: string[] = []
    await new VercelProvider('k', answering(sse({ reasoning: '想', content: 'ok' }))).streamTurn(ask('anthropic/claude-opus-5.6'), { partStart: (index, kind) => { kinds[index] = kind }, chunk: () => {}, partEnd: (index, text) => { parts.push(`${kinds[index]}:${text}`) } })
    expect(parts).toEqual(['reasoning:想', 'text:ok'])
  })

  it('模型列表只留聊天模型,带上列表里给的资料', async () => {
    expect(await new VercelProvider('k', answering({ data: [{ id: 'a/b', type: 'language', context_window: 9, max_tokens: 3, modalities: { input: ['text', 'pdf'] } }, { id: 'e', type: 'embedding' }] })).listModels(signal)).toEqual([{ id: 'a/b', contextWindow: 9, maxOutputTokens: 3, inputs: { image: false, document: true } }])
  })
})
