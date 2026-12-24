import { describe, expect, it } from 'vitest'
import { DeepSeekProvider } from '../deepseek-provider.js'

describe('DeepSeekProvider', () => {
  it('资料表是现役的两个模型(官方 2026-07-24 下线了 deepseek-chat 与 deepseek-reasoner):上下文、输出上限、单价、收不收图片照官方与 models.dev;缓存命中按 prompt_cache_hit_tokens 记', async () => {
    const provider = new DeepSeekProvider('key', async () => new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 5, prompt_cache_hit_tokens: 60, completion_tokens_details: { reasoning_tokens: 2 } } })}\n\ndata: [DONE]\n\n`,
      { status: 200 },
    ))
    expect(provider.models().map((m) => [m.id, m.contextWindow, m.maxOutputTokens, m.pricePerMillionTokens, m.inputs])).toEqual([
      ['deepseek-flash', 1_048_576, 393_216, { input: 0.15, output: 0.6, cacheRead: 0.003 }, { image: true, document: false }],
      ['deepseek-v4-pro', 1_048_576, 393_216, { input: 0.66, output: 1.98, cacheRead: 0.022 }, { image: false, document: false }],
    ])
    expect(provider.model('deepseek-chat')).toBeNull()
    expect(provider.model('deepseek-reasoner')).toBeNull()
    const result = await provider.streamTurn({ modelId: 'deepseek-flash', system: '', messages: [], tools: [], params: {}, signal: new AbortController().signal }, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 5, cachedInputTokens: 60, reasoningTokens: 2 })
  })

  it('高峰价翻倍(官方价格页):北京时间周一到周五 9:00–12:00 与 14:00–18:00,端点含头不含尾;其余时间与周末是原价', () => {
    const provider = new DeepSeekProvider('key')
    const at = (beijing: string) => provider.priceMultiplierAt('deepseek-flash', Date.parse(`${beijing}+08:00`))
    expect(['2026-12-21T09:00:00', '2026-12-21T11:59:59', '2026-12-25T14:00:00', '2026-12-25T17:59:59'].map(at)).toEqual([2, 2, 2, 2])
    expect(['2026-12-21T08:59:59', '2026-12-21T12:00:00', '2026-12-21T13:59:59', '2026-12-21T18:00:00', '2026-12-26T10:00:00', '2026-12-27T15:00:00'].map(at)).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('思考档位(官方 Thinking Mode 页的 OpenAI 格式):两型都能关、官方的 low / high / max 三档、缺省 high;开着的档发 thinking { type: enabled } 加同名的 reasoning_effort,关发 thinking { type: disabled };没选档位什么都不发', async () => {
    const bodies: Record<string, unknown>[] = []
    const provider = new DeepSeekProvider('key', async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`, { status: 200 })
    })
    const base = { system: '', tools: [], signal: new AbortController().signal, messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }] }
    const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
    provider.adoptModelList([...provider.catalog(), { id: 'deepseek-v9-flash', contextWindow: 1_048_576, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0, output: 0 }, thinking: provider.thinkingRules[0].thinking, inputs: { image: false, document: false } }])
    await provider.streamTurn({ ...base, modelId: 'deepseek-flash', params: { thinking: 'low' } }, sink)
    await provider.streamTurn({ ...base, modelId: 'deepseek-flash', params: { thinking: 'high' } }, sink)
    await provider.streamTurn({ ...base, modelId: 'deepseek-v4-pro', params: { thinking: 'max' } }, sink)
    await provider.streamTurn({ ...base, modelId: 'deepseek-v4-pro', params: { thinking: 'off' } }, sink)
    await provider.streamTurn({ ...base, modelId: 'deepseek-flash', params: {} }, sink)
    await provider.streamTurn({ ...base, modelId: 'deepseek-v9-flash', params: { thinking: 'off' } }, sink)
    await provider.streamTurn({ ...base, modelId: 'deepseek-v9-flash', params: {} }, sink)
    const thinkingOf = (body: Record<string, unknown>) => ({ thinking: body.thinking, reasoning_effort: body.reasoning_effort, reasoning: body.reasoning })
    expect(bodies.map(thinkingOf)).toEqual([
      { thinking: { type: 'enabled' }, reasoning_effort: 'low', reasoning: undefined },
      { thinking: { type: 'enabled' }, reasoning_effort: 'high', reasoning: undefined },
      { thinking: { type: 'enabled' }, reasoning_effort: 'max', reasoning: undefined },
      { thinking: { type: 'disabled' }, reasoning_effort: undefined, reasoning: undefined },
      { thinking: undefined, reasoning_effort: undefined, reasoning: undefined },
      { thinking: { type: 'disabled' }, reasoning_effort: undefined, reasoning: undefined },
      { thinking: undefined, reasoning_effort: undefined, reasoning: undefined },
    ])
    const switchable = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
    expect([provider.model('deepseek-flash')?.thinking, provider.model('deepseek-v4-pro')?.thinking]).toEqual([switchable, switchable])
    expect(provider.thinkingRules[0].thinking).toEqual(switchable)
  })

  it('带工具的请求要把之前每一轮的 reasoning_content 都带回去(官方:不带回 400),所以每一轮的助手思考都带', () => {
    const provider = new DeepSeekProvider('key')
    const body = provider.encode({
      modelId: 'deepseek-v4-pro', system: '', tools: [], params: {}, signal: new AbortController().signal,
      messages: [
        { id: 'u1', role: 'user', content: [{ kind: 'text', text: 'a' }] },
        { id: 'a1', role: 'assistant', content: [{ kind: 'reasoning', text: '想过' }, { kind: 'text', text: '答' }] },
        { id: 'u2', role: 'user', content: [{ kind: 'text', text: 'b' }] },
      ],
    })
    expect((body.messages as Array<Record<string, unknown>>)[1]).toEqual({ role: 'assistant', content: '答', reasoning_content: '想过' })
  })

  it('型号列表里带 effort.supported_levels 的照厂商说的交出(官方 /models 页:low / high / max,缺省 high,档名原样收;OpenAI 格式里 thinking 都能关);列表没说的型号按 deepseek- 打头的规则认四档', async () => {
    const provider = new DeepSeekProvider('key', async () => new Response(JSON.stringify({ object: 'list', data: [
      { id: 'deepseek-flash', object: 'model', owned_by: 'deepseek', context_window: 1_048_576, max_output_tokens: 393_216, effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' } },
      { id: 'deepseek-lite', object: 'model', owned_by: 'deepseek', effort: { supported_levels: ['low'], default_level: 'low' } },
      { id: 'deepseek-v9', object: 'model', owned_by: 'deepseek' },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    expect(await provider.listModels(new AbortController().signal)).toEqual([
      { id: 'deepseek-flash', contextWindow: 1_048_576, maxOutputTokens: 393_216, thinking: { thinks: true, graded: ['low', 'high', 'max'], switchable: true, default: 'high' } },
      { id: 'deepseek-lite', thinking: { thinks: true, graded: ['low'], switchable: true, default: 'low' } },
      { id: 'deepseek-v9' },
    ])
    expect(provider.thinkingRules.find((rule) => rule.id.test('deepseek-v9'))?.thinking).toEqual({ levels: ['off', 'low', 'high', 'max'], default: 'high' })
  })

  it('token 计数按官方公布的比例:一个汉字 0.6、其余字符 0.3', () => {
    const tokenizer = new DeepSeekProvider('key').tokenizer()
    expect(tokenizer.method).toBe('deepseek-char-ratio')
    expect(tokenizer.count('')).toBe(0)
    expect(tokenizer.count('abcdefghij')).toBe(3)
    expect(tokenizer.count('你好世界')).toBe(3)
    expect(tokenizer.count('你好 world')).toBe(Math.ceil(2 * 0.6 + 6 * 0.3))
  })
})
