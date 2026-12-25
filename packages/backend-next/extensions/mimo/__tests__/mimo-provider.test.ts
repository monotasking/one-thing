import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { MimoProvider } from '../mimo-provider.js'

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

describe('MimoProvider', () => {
  it('思考只有开关:thinking enabled / disabled,没选不发', () => {
    const provider = new MimoProvider('k')
    expect([undefined, 'on', 'off'].map((level) => provider.encode(request('mimo-v2.6-pro', level as ThinkingLevel | undefined)).thinking)).toEqual([undefined, { type: 'enabled' }, { type: 'disabled' }])
  })

  it('每一轮的思考都带回:带工具调用的历史缺了它,接口答 400', () => {
    expect(assistantField(new MimoProvider('k').encode(request('mimo-v2.6-pro')), 'reasoning_content')).toEqual(['上一轮的思考', '这一轮的思考'])
  })
})
