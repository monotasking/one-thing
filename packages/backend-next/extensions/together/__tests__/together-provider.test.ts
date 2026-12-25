import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { TogetherProvider } from '../together-provider.js'

function request(modelId: string, thinking?: ThinkingLevel): ProviderStreamRequest {
  return {
    modelId, system: '', tools: [], params: thinking === undefined ? {} : { thinking }, signal: new AbortController().signal,
    messages: [
      { id: 'u1', role: 'user', content: [{ kind: 'text', text: '第一问' }] },
      { id: 'a1', role: 'assistant', content: [{ kind: 'reasoning', text: '上一轮的思考' }, { kind: 'text', text: '上一轮的回答' }] },
      { id: 'u2', role: 'user', content: [{ kind: 'text', text: '第二问' }] },
      { id: 'a2', role: 'assistant', content: [{ kind: 'reasoning', text: '这一轮的思考' }, { kind: 'tool_use', id: 'call-1', name: 'read', input: {} }, { kind: 'tool_result', toolUseId: 'call-1', content: '内容', isError: false }] },
    ],
  }
}

function assistantField(body: Record<string, unknown>, field: string): unknown[] {
  return (body.messages as Array<Record<string, unknown>>).filter((message) => message.role === 'assistant').map((message) => message[field])
}

async function streamed(vendor: (fetchImpl: typeof fetch) => { streamTurn: TogetherProvider['streamTurn'] }, modelId: string, chunks: readonly unknown[]): Promise<string[]> {
  const parts: string[] = []
  const reply = [...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), 'data: [DONE]\n\n'].join('')
  const kinds = new Map<number, string>()
  await vendor(async () => new Response(reply, { status: 200 })).streamTurn(request(modelId), { partStart: (index, kind) => { kinds.set(index, kind) }, chunk: () => {}, partEnd: (index, content) => { parts.push(`${kinds.get(index)}:${content}`) } })
  return parts
}

const answering = (body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

describe('TogetherProvider', () => {
  it('思考:强度发 reasoning_effort,关发 reasoning enabled false;只带回这一轮的思考', () => {
    const provider = new TogetherProvider('k')
    const { reasoning, reasoning_effort } = provider.encode(request('moonshotai/Kimi-K3.1-Pro', 'off'))
    expect([reasoning, reasoning_effort]).toEqual([{ enabled: false }, undefined])
    expect(provider.encode(request('moonshotai/Kimi-K3.1-Pro', 'max')).reasoning_effort).toBe('max')
    expect(assistantField(provider.encode(request('zai-org/GLM-5.3')), 'reasoning_content')).toEqual([undefined, '这一轮的思考'])
  })

  it('思考增量两个字段名都认', async () => {
    expect(await streamed((fetchImpl) => new TogetherProvider('k', fetchImpl), 'zai-org/GLM-5.3', [{ choices: [{ delta: { reasoning: '一' } }] }, { choices: [{ delta: { reasoning_content: '二' } }] }, { choices: [{ delta: { content: '答' } }] }])).toEqual(['reasoning:一二', 'text:答'])
  })

  it('模型列表是裸数组,只留聊天类;钥匙不对时报出状态码', async () => {
    const signal = new AbortController().signal
    const provider = new TogetherProvider('k', answering([{ id: 'pic', type: 'image' }, { id: 'talk', type: 'chat', context_length: 1000, pricing: { input: 1, output: 2, cached_input: 0.1 } }]))
    expect(await provider.listModels(signal)).toEqual([{ id: 'talk', contextWindow: 1000, pricePerMillionTokens: { input: 1, output: 2, cacheRead: 0.1 } }])
    await expect(new TogetherProvider('k', async () => new Response('no', { status: 401 })).listModels(signal)).rejects.toMatchObject({ status: 401 })
  })
})
