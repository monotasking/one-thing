import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { SiliconflowProvider } from '../siliconflow-provider.js'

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

describe('SiliconflowProvider', () => {
  it('思考:enable_thinking 只对关得掉的模型发;认档名的发 reasoning_effort,别的换成 thinking_budget', () => {
    const provider = new SiliconflowProvider('k', 'cn')
    const sent = (modelId: string, level?: ThinkingLevel) => { const { enable_thinking, reasoning_effort, thinking_budget } = provider.encode(request(modelId, level)); return [enable_thinking, reasoning_effort, thinking_budget] }
    expect(sent('Qwen/Qwen3.8-27B')).toEqual([undefined, undefined, undefined])
    expect(sent('Qwen/Qwen3.8-27B', 'off')).toEqual([false, undefined, undefined])
    expect(sent('Qwen/Qwen3.8-27B', 'medium')).toEqual([true, 'medium', undefined])
    expect(sent('zai-org/GLM-5.3', 'max')).toEqual([undefined, 'max', undefined])
    expect(sent('moonshotai/Kimi-K2.7-Code', 'low')).toEqual([undefined, undefined, 4096])
  })

  it('只带回最后一条用户消息之后的思考', () => {
    expect(assistantField(new SiliconflowProvider('k', 'cn').encode(request('zai-org/GLM-5.3')), 'reasoning_content')).toEqual([undefined, '这一轮的思考'])
  })
})
