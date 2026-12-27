import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { GroqProvider } from '../groq-provider.js'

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

async function streamed(vendor: (fetchImpl: typeof fetch) => { streamTurn: GroqProvider['streamTurn'] }, modelId: string, chunks: readonly unknown[]): Promise<string[]> {
  const parts: string[] = []
  const reply = [...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), 'data: [DONE]\n\n'].join('')
  const kinds = new Map<number, string>()
  await vendor(async () => new Response(reply, { status: 200 })).streamTurn(request(modelId), { partStart: (index, kind) => { kinds.set(index, kind) }, chunk: () => {}, partEnd: (index, content) => { parts.push(`${kinds.get(index)}:${content}`) } })
  return parts
}

describe('GroqProvider', () => {
  it('思考:reasoning_effort 原样发,Qwen 关发 none;历史思考不带回', () => {
    const provider = new GroqProvider('k')
    expect(provider.encode(request('openai/gpt-oss-120b', 'high')).reasoning_effort).toBe('high')
    expect(provider.encode(request('qwen/qwen3.8-27b', 'off')).reasoning_effort).toBe('none')
    expect(assistantField(provider.encode(request('openai/gpt-oss-120b')), 'reasoning_content')).toEqual([undefined, undefined])
  })

  it('思考增量在 delta.reasoning', async () => {
    expect(await streamed((fetchImpl) => new GroqProvider('k', fetchImpl), 'openai/gpt-oss-120b', [{ choices: [{ delta: { reasoning: '想' } }] }, { choices: [{ delta: { content: '答' } }] }])).toEqual(['reasoning:想', 'text:答'])
  })

  it('一次请求收几张图按模型声明:资料表与接口列表都写着,Qwen 3 张、Muse Spark 5 张,看不了图的不写', async () => {
    const listing = new Response(JSON.stringify({ data: [{ id: 'qwen/qwen3.8-27b' }, { id: 'meta-models/muse-spark-open' }, { id: 'openai/gpt-oss-120b' }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    const provider = new GroqProvider('k', async () => listing)
    expect(provider.model('qwen/qwen3.8-27b')?.maxImages).toBe(3)
    expect(provider.model('openai/gpt-oss-120b')?.maxImages).toBeUndefined()
    expect((await provider.listModels(new AbortController().signal))?.map(({ id, maxImages }) => [id, maxImages])).toEqual([['qwen/qwen3.8-27b', 3], ['meta-models/muse-spark-open', 5], ['openai/gpt-oss-120b', undefined]])
  })
})
