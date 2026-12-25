import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { VolcengineProvider } from '../volcengine-provider.js'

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

describe('VolcengineProvider', () => {
  it('思考:没选不发;强度发 reasoning_effort,关发 thinking disabled,GLM-5.4 关不掉夹到 low', () => {
    const provider = new VolcengineProvider('k', 'general')
    const sent = (modelId: string, level?: ThinkingLevel) => { const { thinking, reasoning_effort } = provider.encode(request(modelId, level)); return [thinking, reasoning_effort] }
    expect(sent('doubao-seed-2-2-turbo-261215')).toEqual([undefined, undefined])
    expect(sent('doubao-seed-2-2-turbo-261215', 'max')).toEqual([undefined, 'max'])
    expect(sent('doubao-seed-2-2-turbo-261215', 'off')).toEqual([{ type: 'disabled' }, undefined])
    expect(sent('glm-5-4-261123', 'off')).toEqual([undefined, 'low'])
  })

  it('每一轮的思考都带回', () => {
    expect(assistantField(new VolcengineProvider('k', 'coding').encode(request('doubao-seed-2.2-turbo')), 'reasoning_content')).toEqual(['上一轮的思考', '这一轮的思考'])
  })

  it('现拉的模型里不要已经下线的', async () => {
    const provider = new VolcengineProvider('k', 'general', answering({ object: 'list', data: [{ id: 'doubao-old', status: 'Shutdown' }, { id: 'doubao-seed-2-2-turbo-261215' }] }))
    expect((await provider.listModels(new AbortController().signal)).map((model) => model.id)).toEqual(['doubao-seed-2-2-turbo-261215'])
  })
})
