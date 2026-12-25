import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { MinimaxProvider } from '../minimax-provider.js'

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

describe('MinimaxProvider', () => {
  it('思考:M4 发 reasoning_effort、关不掉夹到 low;M3 只有开关,发 thinking adaptive / disabled', () => {
    const provider = new MinimaxProvider('k', 'cn')
    const sent = (modelId: string, level?: ThinkingLevel) => { const { thinking, reasoning_effort } = provider.encode(request(modelId, level)); return [thinking, reasoning_effort] }
    expect(sent('MiniMax-M4')).toEqual([undefined, undefined])
    expect(sent('MiniMax-M4', 'xhigh')).toEqual([undefined, 'xhigh'])
    expect(sent('MiniMax-M4', 'off')).toEqual([undefined, 'low'])
    expect(sent('MiniMax-M3', 'on')).toEqual([{ type: 'adaptive' }, undefined])
    expect(sent('MiniMax-M3', 'off')).toEqual([{ type: 'disabled' }, undefined])
  })

  it('每一轮的思考都带回', () => {
    expect(assistantField(new MinimaxProvider('k', 'global').encode(request('MiniMax-M4')), 'reasoning_content')).toEqual(['上一轮的思考', '这一轮的思考'])
  })
})
