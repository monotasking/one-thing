import { describe, expect, it } from 'vitest'
import { NVIDIA_NOT_FOR_CHAT, NvidiaProvider } from '../nvidia-provider.js'

const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
const answering = (body: unknown): typeof fetch => async (input, init) => {
  requests.push({ url: String(input), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {} })
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': typeof body === 'string' ? 'text/event-stream' : 'application/json' } })
}
const signal = new AbortController().signal
const sse = (delta: object): string => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`
const silent = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
const ask = (modelId: string, thinking?: string) => ({ modelId, system: '', messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }], tools: [], params: thinking === undefined ? {} : { thinking }, signal }) as never

describe('nvidia', () => {
  it('思考档位写成这家认的字段', async () => {
    const provider = new NvidiaProvider('k', answering(sse({ content: 'ok' })))
    await provider.streamTurn(ask('z-ai/glm-5.3-flash', 'low'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ reasoning_effort: 'low' })
    await provider.streamTurn(ask('qwen/qwen4-35b-a3b', 'off'), silent)
    expect(requests.at(-1)!.body).toMatchObject({ chat_template_kwargs: { enable_thinking: false } })
  })

  it('思考增量进思考块,正文进正文块', async () => {
    const parts: string[] = []
    const kinds: string[] = []
    await new NvidiaProvider('k', answering(sse({ reasoning_content: '想', content: 'ok' }))).streamTurn(ask('z-ai/glm-5.3-flash'), { partStart: (index, kind) => { kinds[index] = kind }, chunk: () => {}, partEnd: (index, text) => { parts.push(`${kinds[index]}:${text}`) } })
    expect(parts).toEqual(['reasoning:想', 'text:ok'])
  })

  it('嵌入、重排、语音、安全检查这些不是聊天用的型号认得出来,聊天型号不误伤', () => {
    const chat = (id: string): boolean => !NVIDIA_NOT_FOR_CHAT.some((pattern) => pattern.test(id))
    expect(['nvidia/nv-embed-v1', 'nvidia/llama-nemotron-rerank-1b', 'nvidia/magpie-tts-zeroshot', 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3'].filter(chat)).toEqual([])
    expect(['z-ai/glm-5.3-flash', 'nvidia/nemotron-3-ultra-550b-a55b', 'qwen/qwen4-35b-a3b', 'moonshotai/kimi-k3.1-pro'].filter((id) => !chat(id))).toEqual([])
  })
})
