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
    expect(provider.model('claude-sonnet-5-5')).toEqual({ id: 'claude-sonnet-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, thinking: { levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' }, inputs: { image: true, document: true } })
    expect(provider.model('claude-fable-5-1')?.thinking).toEqual({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' })
    expect(provider.tokenizer('claude-opus-5-5')).toBeNull()
    const result = await provider.streamTurn({ modelId: 'claude-sonnet-5-5', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: { thinking: 'medium' }, signal: new AbortController().signal }, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })
    expect(result).toEqual({ finish: 'stop', usage: { inputTokens: 160, outputTokens: 5, cachedInputTokens: 60 }, toolCalls: [] })
    expect(seen[0].url).toBe('https://api.anthropic.com/v1/messages')
    expect([seen[0].headers.get('x-api-key'), seen[0].headers.get('anthropic-version')]).toEqual(['key', '2023-06-01'])
    expect(seen[0].body).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 128_000, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'medium' } })
  })
})

describe('ClaudeProvider 的思考参数', () => {
  const provider = new ClaudeProvider('key')
  const thinkingOf = (modelId: string, thinking?: 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max', maxTokens?: number) => {
    const body = provider.encode({ modelId, system: '', tools: [], params: { ...(thinking === undefined ? {} : { thinking }), ...(maxTokens === undefined ? {} : { maxTokens }) }, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }] })
    return { thinking: body.thinking, output_config: body.output_config, max_tokens: body.max_tokens }
  }

  it('选了档:adaptive + display summarized + output_config.effort;Sonnet 5.5 选关发 between_tools(它拒 disabled),Haiku 5.5 选关发 disabled;关不掉的 Opus 5.5 要关夹到 low', () => {
    expect(thinkingOf('claude-sonnet-5-5', 'max')).toMatchObject({ output_config: { effort: 'max' } })
    expect(thinkingOf('claude-opus-5-5', 'xhigh')).toMatchObject({ output_config: { effort: 'xhigh' } })
    expect(thinkingOf('claude-sonnet-5-5', 'high')).toMatchObject({ thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'high' } })
    expect(thinkingOf('claude-sonnet-5-5', 'off')).toMatchObject({ thinking: { type: 'between_tools' }, output_config: undefined })
    expect(thinkingOf('claude-haiku-5-5', 'off')).toMatchObject({ thinking: { type: 'disabled' }, output_config: undefined })
    expect(thinkingOf('claude-opus-5-5', 'off')).toMatchObject({ thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'low' } })
  })

  it('没选档:缺省会想的(5.x 一代)只带 adaptive + summarized 把想的内容要回来、不带 effort;缺省不想的(4.6 起到 4.8、更早的预算一代)什么都不发', () => {
    expect(thinkingOf('claude-opus-5-5')).toMatchObject({ thinking: { type: 'adaptive', display: 'summarized' }, output_config: undefined })
    provider.adoptModelList([...provider.catalog(), ...['claude-opus-4-8', 'claude-sonnet-4-5-20250929'].map((id) => ({ id, contextWindow: 200_000, maxOutputTokens: 64_000, pricePerMillionTokens: { input: 3, output: 15 }, thinking: provider.thinkingRules.find((rule) => rule.id.test(id))!.thinking, inputs: { image: true, document: true } }))])
    expect(thinkingOf('claude-opus-4-8')).toMatchObject({ thinking: undefined, output_config: undefined })
    expect(thinkingOf('claude-sonnet-4-5-20250929')).toMatchObject({ thinking: undefined, output_config: undefined })
  })

  it('预算一代(3.7、4、4.1、4.5)选了档发 enabled + budget_tokens(低 4096、中 8192、高 16384),max_tokens 不够时抬到预算 + 4096;选关发 disabled', () => {
    expect(thinkingOf('claude-sonnet-4-5-20250929', 'low')).toMatchObject({ thinking: { type: 'enabled', budget_tokens: 4_096 }, output_config: undefined, max_tokens: 64_000 })
    expect(thinkingOf('claude-sonnet-4-5-20250929', 'high', 8_000)).toMatchObject({ thinking: { type: 'enabled', budget_tokens: 16_384 }, max_tokens: 20_480 })
    expect(thinkingOf('claude-sonnet-4-5-20250929', 'off')).toMatchObject({ thinking: { type: 'disabled' } })
    expect(thinkingOf('claude-opus-4-8', 'medium')).toMatchObject({ thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'medium' } })
  })

  it('型号规则:新型号按家族认档,3.x 老型号与对不上的分开', () => {
    const thinkingOfId = (id: string) => provider.thinkingRules.find((rule) => rule.id.test(id))?.thinking
    expect(thinkingOfId('claude-fable-5-2')).toEqual({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' })
    expect(thinkingOfId('claude-opus-5')).toEqual({ levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' })
    expect(thinkingOfId('claude-sonnet-4-6')).toEqual({ levels: ['off', 'low', 'medium', 'high', 'max'], default: 'off' })
    expect(thinkingOfId('claude-opus-4-8')).toEqual({ levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'off' })
    for (const id of ['claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-6']) expect(thinkingOfId(id)).toEqual({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' })
    expect(thinkingOfId('claude-haiku-4-5-20251001')).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'off' })
    expect(thinkingOfId('claude-3-5-haiku-20241022')).toEqual({ levels: ['off'], default: 'off' })
    expect(thinkingOfId('claude-opus-6')).toEqual({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' })
  })
})

describe('ClaudeProvider 的提示缓存', () => {
  const user = { id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }
  const base = { modelId: 'claude-opus-5-5', system: '你是助手', messages: [user], tools: [], params: {}, signal: new AbortController().signal }
  const encode = (request: Partial<Parameters<ClaudeProvider['encode']>[0]>) => new ClaudeProvider('key').encode({ ...base, ...request })

  it('会接着聊的请求(带工具,或已经有过回答)开缓存:系统提示末尾一个断点,整个请求末尾一个自动断点', () => {
    const cached = { cache_control: { type: 'ephemeral' }, system: [{ type: 'text', text: '你是助手', cache_control: { type: 'ephemeral' } }] }
    expect(encode({ tools: [{ name: 'read', description: '读', inputSchema: { type: 'object' } }] as never })).toMatchObject(cached)
    expect(encode({ messages: [user, { id: 'a', role: 'assistant', content: [{ kind: 'text', text: '答' }] }, user] })).toMatchObject(cached)
  })

  it('一次性的请求(起标题、压缩、翻译)不开:写进去的缓存没人再读,只会多付写入价', () => {
    const body = encode({})
    expect(body.system).toBe('你是助手')
    expect(body).not.toHaveProperty('cache_control')
  })

  it('没有系统提示时只留请求末尾的自动断点', () => {
    const body = encode({ system: '', tools: [{ name: 'read', description: '读', inputSchema: { type: 'object' } }] as never })
    expect(body).not.toHaveProperty('system')
    expect(body.cache_control).toEqual({ type: 'ephemeral' })
  })
})

describe('ClaudeProvider 的模型列表', () => {
  it('Models API 的 capabilities 照实交出:看图、读 PDF、会不会想、支持哪几档 effort(能不能关、缺省哪档接口不说,留给下面几层);没有 capabilities 的只带上下文与输出上限', async () => {
    const provider = new ClaudeProvider('sk-ant', async () => new Response(JSON.stringify({ data: [
      { id: 'claude-next', max_input_tokens: 500_000, max_tokens: 32_000, capabilities: { image_input: { supported: true }, pdf_input: { supported: false }, thinking: { supported: true }, effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true } } } },
      { id: 'claude-plain', max_input_tokens: 200_000, max_tokens: 8_000, capabilities: null },
      { id: 'claude-opus-4-7', max_input_tokens: 1_000_000, max_tokens: 128_000, capabilities: { thinking: { supported: true, types: { adaptive: { supported: true } } }, effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true } } } },
      { id: 'claude-quiet', max_input_tokens: 200_000, max_tokens: 8_000, capabilities: { thinking: { supported: false } } },
    ], has_more: false }), { status: 200, headers: { 'content-type': 'application/json' } }))
    expect(await provider.listModels(new AbortController().signal)).toEqual([
      { id: 'claude-next', contextWindow: 500_000, maxOutputTokens: 32_000, inputs: { image: true, document: false }, thinking: { thinks: true, graded: ['low', 'medium', 'high'] } },
      { id: 'claude-plain', contextWindow: 200_000, maxOutputTokens: 8_000 },
      { id: 'claude-opus-4-7', contextWindow: 1_000_000, maxOutputTokens: 128_000, inputs: { image: false, document: false }, thinking: { thinks: true, graded: ['low', 'medium', 'high'] } },
      { id: 'claude-quiet', contextWindow: 200_000, maxOutputTokens: 8_000, inputs: { image: false, document: false }, thinking: { thinks: false } },
    ])
  })
})
