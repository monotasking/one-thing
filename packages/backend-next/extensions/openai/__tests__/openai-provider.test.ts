import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS, type ThinkingLevel } from '@onething/contract/stages'
import { ProviderHttpError } from '@onething/backend-next/extension'
import { OpenAIVendor } from '../openai-provider.js'

const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }

function sse(events: ReadonlyArray<{ type: string } & Record<string, unknown>>): Response {
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

const completed = (usage: Record<string, unknown>) => ({ type: 'response.completed', response: { usage, incomplete_details: null } })

function recordingVendor() {
  const seen: Array<{ url: string; body: Record<string, unknown> }> = []
  const vendor = new OpenAIVendor('sk-test', async (url, init) => {
    seen.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    return sse([completed({ input_tokens: 1, output_tokens: 1 })])
  })
  return { vendor, seen }
}

function turn(modelId: string, thinking?: ThinkingLevel) {
  return { modelId, system: 'sys', tools: [], signal: new AbortController().signal, messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }], params: thinking === undefined ? {} : { thinking } }
}

describe('OpenAIVendor', () => {
  it('模型表:id 不重复,档位是 THINKING_LEVELS 的子集且含缺省档,单价、上下文与输出上限是非负数', () => {
    const models = new OpenAIVendor('k').models()
    expect(new Set(models.map((m) => m.id)).size).toBe(models.length)
    for (const model of models) {
      expect(model.thinking.levels.every((level) => THINKING_LEVELS.includes(level))).toBe(true)
      expect(model.thinking.levels).toContain(model.thinking.default)
      expect(model.pricePerMillionTokens.input).toBeGreaterThanOrEqual(0)
      expect(model.pricePerMillionTokens.output).toBeGreaterThanOrEqual(0)
      expect(model.contextWindow).toBeGreaterThan(0)
      expect(model.maxOutputTokens).toBeGreaterThan(0)
    }
    expect(new OpenAIVendor('k').model('gpt-5.5')).toMatchObject({ contextWindow: 1_050_000, pricePerMillionTokens: { input: 5, output: 30 }, inputs: { image: true, document: true } })
  })

  it('请求打到 /v1/responses、store 为 false;思考:缺省档位不定 effort、缺省会想的只要 summary auto(不要就拿不回想的内容),缺省不想的(gpt-5.4 一族)什么都不发,低中高发 effort 带 summary auto,gpt-5.5 关发 effort none,o3 关不掉按 low 发,gpt-4o 什么都不发也不带 include', async () => {
    const { vendor, seen } = recordingVendor()
    for (const level of [undefined, 'low', 'medium', 'high', 'off'] as const) await vendor.streamTurn(turn('gpt-5.5', level), sink)
    await vendor.streamTurn(turn('o3', 'off'), sink)
    await vendor.streamTurn(turn('gpt-4o', 'high'), sink)
    await vendor.streamTurn(turn('gpt-5.4'), sink)
    expect(seen[0].url).toBe('https://api.openai.com/v1/responses')
    expect(seen[0].body).toMatchObject({ model: 'gpt-5.5', instructions: 'sys', store: false, include: ['reasoning.encrypted_content'], stream: true })
    expect(seen.map((s) => s.body.reasoning)).toEqual([
      { summary: 'auto' },
      { effort: 'low', summary: 'auto' },
      { effort: 'medium', summary: 'auto' },
      { effort: 'high', summary: 'auto' },
      { effort: 'none' },
      { effort: 'low', summary: 'auto' },
      undefined,
      undefined,
    ])
    expect(seen.map((s) => 'reasoning_effort' in s.body)).toEqual([false, false, false, false, false, false, false, false])
    expect(seen[6].body.include).toBeUndefined()
  })

  it('用量:缓存命中读 input_tokens_details.cached_tokens,推理读 output_tokens_details.reasoning_tokens', async () => {
    const vendor = new OpenAIVendor('sk-test', async () => sse([
      { type: 'response.output_text.delta', output_index: 0, item_id: 'm', content_index: 0, delta: 'hi' },
      completed({ input_tokens: 100, output_tokens: 9, input_tokens_details: { cached_tokens: 60 }, output_tokens_details: { reasoning_tokens: 4 } }),
    ]))
    const result = await vendor.streamTurn(turn('gpt-5.5'), sink)
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 9, cachedInputTokens: 60, reasoningTokens: 4 })
  })

  it('空钥匙当场 401,不出网', async () => {
    const calls: string[] = []
    const vendor = new OpenAIVendor('', async (url) => {
      calls.push(String(url))
      return sse([])
    })
    const failure = await vendor.streamTurn(turn('gpt-5.5'), sink).catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(ProviderHttpError)
    expect((failure as ProviderHttpError).status).toBe(401)
    expect(calls).toEqual([])
  })

  it('型号规则(官方 reasoning 指南与模型页):现拉回来、资料表里没有的型号按家族认档;-chat / 4 一代不思考,gpt-5 一代与 o 系关不掉,5.1–5.4 能关且缺省不想,5.5 以后能关缺省中档,pro 从 medium 起,最早那只只有 high', () => {
    const rules = new OpenAIVendor('k').thinkingRules
    const thinkingOf = (id: string) => rules.find((rule) => rule.id.test(id))?.thinking
    expect(thinkingOf('gpt-5-chat-latest')).toEqual({ levels: ['off'], default: 'off' })
    expect(thinkingOf('gpt-4.1-mini')).toEqual({ levels: ['off'], default: 'off' })
    expect(thinkingOf('gpt-5-pro')).toEqual({ levels: ['high'], default: 'high' })
    expect(thinkingOf('gpt-5.5-pro')).toEqual({ levels: ['medium', 'high', 'xhigh'], default: 'high' })
    expect(thinkingOf('gpt-5.1-codex-max')).toEqual({ levels: ['low', 'medium', 'high'], default: 'medium' })
    expect(thinkingOf('gpt-5-mini-2025-08-07')).toEqual({ levels: ['minimal', 'low', 'medium', 'high'], default: 'medium' })
    expect(thinkingOf('gpt-5.3-mini')).toEqual({ levels: ['off', 'low', 'medium', 'high', 'xhigh'], default: 'off' })
    expect(thinkingOf('gpt-5.7')).toEqual({ levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' })
    expect(thinkingOf('gpt-6.2-nova')).toEqual({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' })
    expect(thinkingOf('gpt-5.1-2025-11-13')).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'off' })
    expect(thinkingOf('gpt-5.3-codex-spark')).toEqual({ levels: ['low', 'medium', 'high', 'xhigh'], default: 'medium' })
    expect(thinkingOf('o4-mini')).toEqual({ levels: ['low', 'medium', 'high'], default: 'medium' })
    expect(thinkingOf('davinci-002')).toBeUndefined()
  })
})
