import { describe, expect, it } from 'vitest'
import { ClaudeProvider } from '../claude-provider.js'

describe('ClaudeProvider', () => {
  it('四个模型带窗口、输出上限与单价;走 api.anthropic.com 的 /v1/messages 并带 x-api-key;用量与缓存命中按协议类读', async () => {
    const seen: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
    const provider = new ClaudeProvider('key', async (url, init) => {
      seen.push({ url: String(url), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: JSON.parse(String(init?.body)) })
      const events = [
        { type: 'message_start', message: { usage: { input_tokens: 100, cache_read_input_tokens: 60, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
        { type: 'message_stop' },
      ]
      return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 })
    })
    expect(provider.models().map((m) => m.id)).toEqual(['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
    expect(provider.model('claude-sonnet-5-5')).toEqual({ id: 'claude-sonnet-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } })
    expect(provider.model('claude-fable-5-1')?.thinking).toEqual({ levels: ['low', 'medium', 'high'], default: 'high' })
    expect(provider.tokenizer('claude-opus-5-5')).toBeNull()
    const result = await provider.streamTurn({ modelId: 'claude-sonnet-5-5', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: { thinking: 'medium' }, signal: new AbortController().signal }, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })
    expect(result).toEqual({ finish: 'stop', usage: { inputTokens: 100, outputTokens: 5, cachedInputTokens: 60 }, toolCalls: [] })
    expect(seen[0].url).toBe('https://api.anthropic.com/v1/messages')
    expect([seen[0].headers.get('x-api-key'), seen[0].headers.get('anthropic-version')]).toEqual(['key', '2023-06-01'])
    expect(seen[0].body).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 128_000, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'medium' } })
  })
})

describe('ClaudeProvider 的模型列表', () => {
  it('Models API 的 capabilities 给表里没有的模型用:看图、读 PDF、思考强度档(effort 支持哪几档就是哪几档,缺省最高那档);没有 capabilities 的只带上下文与输出上限', async () => {
    const provider = new ClaudeProvider('sk-ant', async () => new Response(JSON.stringify({ data: [
      { id: 'claude-next', max_input_tokens: 500_000, max_tokens: 32_000, capabilities: { image_input: { supported: true }, pdf_input: { supported: false }, thinking: { supported: true }, effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true } } } },
      { id: 'claude-plain', max_input_tokens: 200_000, max_tokens: 8_000, capabilities: null },
    ], has_more: false }), { status: 200, headers: { 'content-type': 'application/json' } }))
    expect(await provider.listModels(new AbortController().signal)).toEqual([
      { id: 'claude-next', contextWindow: 500_000, maxOutputTokens: 32_000, inputs: { image: true, document: false }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' } },
      { id: 'claude-plain', contextWindow: 200_000, maxOutputTokens: 8_000 },
    ])
  })
})
