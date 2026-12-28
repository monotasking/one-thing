import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS, type ThinkingLevel } from '@onething/contract/stages'
import { ProviderHttpError } from '@onething/backend-next/extension'
import { OpenRouterVendor } from '../openrouter-provider.js'

const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }

function chatStream(chunks: readonly Record<string, unknown>[]): Response {
  return new Response([...chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`), 'data: [DONE]\n\n'].join(''), { status: 200 })
}

const OK = { choices: [{ delta: { content: 'ok' } }] }

function recordingVendor() {
  const seen: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
  const vendor = new OpenRouterVendor('sk-or-test', async (url, init) => {
    seen.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) })
    return chatStream([OK])
  })
  return { vendor, seen }
}

function turn(modelId: string, thinking?: ThinkingLevel) {
  return { modelId, system: '', tools: [], signal: new AbortController().signal, messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }], params: thinking === undefined ? {} : { thinking } }
}

describe('OpenRouterVendor', () => {
  it('模型表:id 不重复、都是「厂牌/型号」,档位是 THINKING_LEVELS 的子集且含缺省档,单价、上下文与输出上限是非负数', () => {
    const models = new OpenRouterVendor('k').models()
    expect(new Set(models.map((m) => m.id)).size).toBe(models.length)
    for (const model of models) {
      expect(model.id).toMatch(/^[a-z0-9-]+\/[a-z0-9.-]+$/)
      expect(model.thinking.levels.every((level) => THINKING_LEVELS.includes(level))).toBe(true)
      expect(model.thinking.levels).toContain(model.thinking.default)
      expect(model.pricePerMillionTokens.input).toBeGreaterThanOrEqual(0)
      expect(model.pricePerMillionTokens.output).toBeGreaterThanOrEqual(0)
      expect(model.contextWindow).toBeGreaterThan(0)
      expect(model.maxOutputTokens).toBeGreaterThan(0)
    }
  })

  it('请求打到 /api/v1/chat/completions,带 Bearer 钥匙与 HTTP-Referer、X-Title 两个署名头', async () => {
    const { vendor, seen } = recordingVendor()
    await vendor.streamTurn(turn('openai/gpt-4o'), sink)
    expect(seen[0].url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(seen[0].headers.get('authorization')).toBe('Bearer sk-or-test')
    expect(seen[0].headers.get('http-referer')).toBe('https://onething.app')
    expect(seen[0].headers.get('x-title')).toBe('onething')
    expect(seen[0].body).toMatchObject({ model: 'openai/gpt-4o', stream: true, stream_options: { include_usage: true } })
  })

  it('思考:缺省档位不发 reasoning,低中高发 reasoning.effort,关发 reasoning.enabled false;关不掉的 claude-opus 选关按 low 发,gpt-4o 什么都不发;从不发顶层 reasoning_effort', async () => {
    const { vendor, seen } = recordingVendor()
    for (const level of [undefined, 'low', 'medium', 'high', 'max', 'off'] as const) await vendor.streamTurn(turn('anthropic/claude-sonnet-5.5', level), sink)
    await vendor.streamTurn(turn('anthropic/claude-opus-5.5', 'off'), sink)
    await vendor.streamTurn(turn('openai/gpt-4o', 'high'), sink)
    expect(seen.map((s) => s.body.reasoning)).toEqual([
      undefined,
      { effort: 'low' },
      { effort: 'medium' },
      { effort: 'high' },
      { effort: 'max' },
      { enabled: false },
      { effort: 'low' },
      undefined,
    ])
    expect(seen.some((s) => 'reasoning_effort' in s.body)).toBe(false)
  })

  it('思考文字读 delta.reasoning、上屏成推理块,正文另成文本块;下一轮的助手消息不带 reasoning_content 回传', async () => {
    const bodies: Record<string, unknown>[] = []
    const vendor = new OpenRouterVendor('sk-or-test', async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return chatStream([
        { choices: [{ delta: { reasoning: '先想' } }] },
        { choices: [{ delta: { reasoning: '一想', reasoning_content: '不该读这一格' } }] },
        { choices: [{ delta: { content: '答' } }] },
      ])
    })
    const events: string[] = []
    const recorder = {
      partStart: (i: number, kind: string) => { events.push(`start ${i} ${kind}`) },
      chunk: (i: number, text: string) => { events.push(`chunk ${i} ${text}`) },
      partEnd: (i: number, content: string) => { events.push(`end ${i} ${content}`) },
    }
    await vendor.streamTurn(turn('anthropic/claude-sonnet-5.5'), recorder)
    expect(events).toEqual(['start 0 reasoning', 'chunk 0 先想', 'chunk 0 一想', 'end 0 先想一想', 'start 1 text', 'chunk 1 答', 'end 1 答'])
    await vendor.streamTurn({
      ...turn('anthropic/claude-sonnet-5.5'),
      messages: [
        { id: 'u1', role: 'user', content: [{ kind: 'text', text: 'x' }] },
        { id: 'a1', role: 'assistant', content: [{ kind: 'reasoning', text: '先想一想' }, { kind: 'text', text: '答' }] },
      ],
    }, sink)
    expect(bodies[1].messages).toEqual([{ role: 'user', content: 'x' }, { role: 'assistant', content: '答' }])
  })

  it('用量:缓存命中与推理 token 照 OpenAI 的字段读,OpenRouter 自报的 cost 不进用量', async () => {
    const vendor = new OpenRouterVendor('sk-or-test', async () => chatStream([
      OK,
      { choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, cost: 0.0042, prompt_tokens_details: { cached_tokens: 80, cache_write_tokens: 10 }, completion_tokens_details: { reasoning_tokens: 12 } } },
    ]))
    const result = await vendor.streamTurn(turn('anthropic/claude-sonnet-5.5'), sink)
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 30, cachedInputTokens: 80, cacheWriteInputTokens: 10, reasoningTokens: 12 })
  })

  it('空钥匙当场 401,不出网', async () => {
    const calls: string[] = []
    const vendor = new OpenRouterVendor('', async (url) => {
      calls.push(String(url))
      return chatStream([OK])
    })
    const failure = await vendor.streamTurn(turn('openai/gpt-4o'), sink).catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(ProviderHttpError)
    expect((failure as ProviderHttpError).status).toBe(401)
    expect(calls).toEqual([])
  })
})

describe('OpenRouterVendor 的模型列表', () => {
  it('厂商接口给的上下文、单价(每 token 的美元数换成每百万)、看图读文件、会不会思考都用上;只出图不出字的不列', async () => {
    const vendor = new OpenRouterVendor('sk-or', async () => new Response(JSON.stringify({ data: [
      { id: 'acme/thinker-2', context_length: 200_000, pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003', input_cache_write: '0.00000375' }, architecture: { input_modalities: ['text', 'image', 'file'], output_modalities: ['text'] }, top_provider: { max_completion_tokens: 64_000 }, supported_parameters: ['tools', 'reasoning'] },
      { id: 'acme/painter', context_length: 32_000, pricing: { prompt: '0', completion: '0' }, architecture: { input_modalities: ['text'], output_modalities: ['image'] } },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    expect(await vendor.listModels(new AbortController().signal)).toEqual([{
      id: 'acme/thinker-2', contextWindow: 200_000, maxOutputTokens: 64_000, pricePerMillionTokens: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
      thinking: { thinks: true, graded: ['low', 'medium', 'high'] }, inputs: { image: true, document: true }, tools: true, imageOutput: false,
    }])
  })

  it('模型对象带 reasoning 一格时照它说的认档(OpenRouter 模型列表:supported_efforts、default_effort、default_enabled、mandatory):不强制的能关,缺省关着的缺省是关;强制的没有关;什么都没说的不思考', async () => {
    const vendor = new OpenRouterVendor('sk-or', async () => new Response(JSON.stringify({ data: [
      { id: 'acme/hybrid', context_length: 100_000, architecture: { output_modalities: ['text'] }, supported_parameters: ['reasoning'], reasoning: { supported_efforts: ['none', 'low', 'medium', 'high', 'xhigh'], default_effort: 'medium', default_enabled: false, mandatory: false } },
      { id: 'acme/always', context_length: 100_000, architecture: { output_modalities: ['text'] }, supported_parameters: ['reasoning'], reasoning: { supported_efforts: ['low', 'high'], default_effort: 'high', default_enabled: true, mandatory: true } },
      { id: 'acme/plain', context_length: 100_000, architecture: { output_modalities: ['text'] }, supported_parameters: ['tools'] },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const listed = await vendor.listModels(new AbortController().signal)
    expect(listed.map((one) => [one.id, one.thinking])).toEqual([
      ['acme/hybrid', { thinks: true, graded: ['low', 'medium', 'high', 'xhigh'], switchable: true, default: 'off' }],
      ['acme/always', { thinks: true, graded: ['low', 'high'], switchable: false, default: 'high' }],
      ['acme/plain', { thinks: false }],
    ])
  })
})
