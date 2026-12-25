import { describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { MistralProvider } from '../mistral-provider.js'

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

async function streamed(vendor: (fetchImpl: typeof fetch) => { streamTurn: MistralProvider['streamTurn'] }, modelId: string, chunks: readonly unknown[]): Promise<string[]> {
  const parts: string[] = []
  const reply = [...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), 'data: [DONE]\n\n'].join('')
  const kinds = new Map<number, string>()
  await vendor(async () => new Response(reply, { status: 200 })).streamTurn(request(modelId), { partStart: (index, kind) => { kinds.set(index, kind) }, chunk: () => {}, partEnd: (index, content) => { parts.push(`${kinds.get(index)}:${content}`) } })
  return parts
}

const answering = (body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

describe('MistralProvider', () => {
  it('请求形状:没有 stream_options 与 reasoning_content,思考放进 content 的 thinking 块并每轮带回', () => {
    const body = new MistralProvider('k').encode(request('mistral-large-4', 'medium'))
    expect(body).not.toHaveProperty('stream_options')
    expect(body.reasoning_effort).toBe('medium')
    expect(assistantField(body, 'reasoning_content')).toEqual([undefined, undefined])
    expect(assistantField(body, 'content')).toEqual([
      [{ type: 'thinking', thinking: [{ type: 'text', text: '上一轮的思考' }] }, { type: 'text', text: '上一轮的回答' }],
      [{ type: 'thinking', thinking: [{ type: 'text', text: '这一轮的思考' }] }],
    ])
  })

  it('工具调用 id 换成 9 位字母数字,调用与结果对得上;已经合规的不动', () => {
    const [call, result] = (new MistralProvider('k').encode(request('mistral-large-4')).messages as Array<Record<string, unknown>>).slice(-2)
    const id = (call!.tool_calls as Array<{ id: string }>)[0]!.id
    expect(id).toMatch(/^[a-zA-Z0-9]{9}$/)
    expect(result!.tool_call_id).toBe(id)
    const kept = new MistralProvider('k').encode({ ...request('mistral-large-4'), messages: [{ id: 'a', role: 'assistant', content: [{ kind: 'tool_use', id: 'Ab3dEf6hI', name: 'read', input: {} }] }] })
    expect((kept.messages as Array<{ tool_calls: Array<{ id: string }> }>)[0]!.tool_calls[0]!.id).toBe('Ab3dEf6hI')
  })

  it('工具结果后面跟用户消息时中间补一句助手的话;PDF 走 document_url', () => {
    const base = request('mistral-large-4')
    const body = new MistralProvider('k').encode({ ...base, messages: [...base.messages, { id: 'u3', role: 'user', content: [{ kind: 'document', name: 'a.pdf', mime: 'application/pdf', data: 'QQ==' }] }] })
    const messages = body.messages as Array<Record<string, unknown>>
    expect(messages.slice(-3).map((message) => message.role)).toEqual(['tool', 'assistant', 'user'])
    expect(messages.at(-1)!.content).toEqual([{ type: 'document_url', document_url: 'data:application/pdf;base64,QQ==', document_name: 'a.pdf' }])
  })

  it('流式:thinking 块出思考,同一帧里的收尾块与第一段正文分得开,之后是普通字符串', async () => {
    const thinking = (text: string) => ({ type: 'thinking', thinking: [{ type: 'text', text }] })
    expect(await streamed((fetchImpl) => new MistralProvider('k', fetchImpl), 'mistral-large-4', [
      { choices: [{ delta: { content: [thinking('想')] } }] },
      { choices: [{ delta: { content: [thinking('完'), { type: 'text', text: '答' }] } }] },
      { choices: [{ delta: { content: '案' } }] },
    ])).toEqual(['reasoning:想完', 'text:答案'])
  })

  it('现拉的模型:不能聊天的不列,上下文读 max_context_length', async () => {
    const provider = new MistralProvider('k', answering({ object: 'list', data: [{ id: 'mistral-embed', capabilities: { completion_chat: false } }, { id: 'mistral-large-4', max_context_length: 1048576, capabilities: { completion_chat: true } }] }))
    expect(await provider.listModels(new AbortController().signal)).toEqual([{ id: 'mistral-large-4', contextWindow: 1048576 }])
  })
})
