import { describe, expect, it } from 'vitest'
import { TencentProvider } from '../tencent-provider.js'

const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
const answering = (body: unknown): typeof fetch => async (input, init) => {
  requests.push({ url: String(input), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {} })
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': typeof body === 'string' ? 'text/event-stream' : 'application/json' } })
}
const signal = new AbortController().signal
const sse = (delta: object): string => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`
const silent = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
const ask = (modelId: string, thinking?: string) => ({ modelId, system: '', messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }], tools: [], params: thinking === undefined ? {} : { thinking }, signal }) as never

describe('tencent', () => {
  it('思考档位写成这家认的字段', async () => {
    const provider = new TencentProvider('k', answering(sse({ content: 'ok' })))
    await provider.streamTurn(ask('hy4', 'off'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ reasoning_effort: 'none' })
    await provider.streamTurn(ask('glm-5.3', 'max'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ reasoning_effort: 'max' })
    await provider.streamTurn(ask('deepseek-v4.1-flash', 'off'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ thinking: { type: 'disabled' } })
  })

  it('思考增量进思考块,正文进正文块', async () => {
    const parts: string[] = []
    const kinds: string[] = []
    await new TencentProvider('k', answering(sse({ reasoning_content: '想', content: 'ok' }))).streamTurn(ask('hy4'), { partStart: (index, kind) => { kinds[index] = kind }, chunk: () => {}, partEnd: (index, text) => { parts.push(`${kinds[index]}:${text}`) } })
    expect(parts).toEqual(['reasoning:想', 'text:ok'])
  })

  it('模型列表只留聊天模型,带上列表里给的资料', async () => {
    expect(await new TencentProvider('k', answering({ data: [{ id: 'hy4' }] })).listModels(signal)).toEqual([{ id: 'hy4' }])
  })
})
