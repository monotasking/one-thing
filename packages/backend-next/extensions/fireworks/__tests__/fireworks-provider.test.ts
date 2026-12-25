import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { FireworksProvider } from '../fireworks-provider.js'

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

const answering = (body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

describe('FireworksProvider', () => {
  it('思考:reasoning_effort,关发 none;只带回这一轮的思考', () => {
    const body = new FireworksProvider('k').encode(request('accounts/fireworks/models/kimi-k3p1-pro', 'off'))
    expect(body.reasoning_effort).toBe('none')
    expect(assistantField(body, 'reasoning_content')).toEqual([undefined, '这一轮的思考'])
  })

  it('现拉的模型:不能聊天的不列,看图能力听接口的', async () => {
    const provider = new FireworksProvider('k', answering({ object: 'list', data: [{ id: 'a', supports_chat: false }, { id: 'b', supports_chat: true, supports_image_input: true, context_length: 1000 }] }))
    expect(await provider.listModels(new AbortController().signal)).toEqual([{ id: 'b', contextWindow: 1000, inputs: { image: true, document: false } }])
  })
})
