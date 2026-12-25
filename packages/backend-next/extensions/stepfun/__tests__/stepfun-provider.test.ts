import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { StepfunProvider } from '../stepfun-provider.js'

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

async function streamed(vendor: (fetchImpl: typeof fetch) => { streamTurn: StepfunProvider['streamTurn'] }, modelId: string, chunks: readonly unknown[]): Promise<string[]> {
  const parts: string[] = []
  const reply = [...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), 'data: [DONE]\n\n'].join('')
  const kinds = new Map<number, string>()
  await vendor(async () => new Response(reply, { status: 200 })).streamTurn(request(modelId), { partStart: (index, kind) => { kinds.set(index, kind) }, chunk: () => {}, partEnd: (index, content) => { parts.push(`${kinds.get(index)}:${content}`) } })
  return parts
}

describe('StepfunProvider', () => {
  it('思考:reasoning_effort 原样发,没选不发,关不掉夹到 low;Step 3.5 只有两档,选 medium 夹到最近的一档', () => {
    const provider = new StepfunProvider('k', 'cn')
    const sent = (modelId: string, level?: ThinkingLevel) => provider.encode(request(modelId, level)).reasoning_effort
    expect([sent('step-5'), sent('step-5', 'max'), sent('step-5', 'off')]).toEqual([undefined, 'max', 'low'])
    expect(['low', 'high']).toContain(sent('step-3.5-flash', 'medium'))
  })

  it('增量同时带 reasoning 与 reasoning_content 时只出一份', async () => {
    expect(await streamed((fetchImpl) => new StepfunProvider('k', 'cn', fetchImpl), 'step-5', [{ choices: [{ delta: { reasoning: '想', reasoning_content: '想' } }] }, { choices: [{ delta: { content: '答' } }] }])).toEqual(['reasoning:想', 'text:答'])
  })
})
