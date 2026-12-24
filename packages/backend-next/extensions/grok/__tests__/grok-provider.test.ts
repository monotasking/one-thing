import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS, type ThinkingLevel } from '@onething/contract/stages'
import { ProviderHttpError } from '@onething/backend-next/extension'
import { GrokVendor } from '../grok-provider.js'

const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }

function chatStream(chunks: readonly Record<string, unknown>[]): Response {
  return new Response([...chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`), 'data: [DONE]\n\n'].join(''), { status: 200 })
}

const OK = { choices: [{ delta: { content: 'ok' } }] }

function recordingVendor() {
  const seen: Array<{ url: string; body: Record<string, unknown> }> = []
  const vendor = new GrokVendor('xai-test', async (url, init) => {
    seen.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    return chatStream([OK])
  })
  return { vendor, seen }
}

function turn(modelId: string, thinking?: ThinkingLevel) {
  return { modelId, system: '', tools: [], signal: new AbortController().signal, messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }], params: thinking === undefined ? {} : { thinking } }
}

describe('GrokVendor', () => {
  it('模型表:id 不重复,档位是 THINKING_LEVELS 的子集且含缺省档,单价、上下文与输出上限是非负数;Chat 线读图不读 PDF', () => {
    const models = new GrokVendor('k').models()
    expect(new Set(models.map((m) => m.id)).size).toBe(models.length)
    for (const model of models) {
      expect(model.thinking.levels.every((level) => THINKING_LEVELS.includes(level))).toBe(true)
      expect(model.thinking.levels).toContain(model.thinking.default)
      expect(model.pricePerMillionTokens.input).toBeGreaterThanOrEqual(0)
      expect(model.pricePerMillionTokens.output).toBeGreaterThanOrEqual(0)
      expect(model.contextWindow).toBeGreaterThan(0)
      expect(model.maxOutputTokens).toBeGreaterThan(0)
      expect(model.inputs).toEqual({ image: true, document: false })
    }
  })

  it('请求打到 /v1/chat/completions;思考走顶层 reasoning_effort:缺省档位不发,4.7 low 到 xhigh 原样发、关不掉选关按 low 发,4.3 关发 none,4.20 没有档位什么都不发', async () => {
    const { vendor, seen } = recordingVendor()
    for (const level of [undefined, 'low', 'medium', 'high', 'xhigh', 'off'] as const) await vendor.streamTurn(turn('grok-4.7', level), sink)
    await vendor.streamTurn(turn('grok-4.3', 'off'), sink)
    await vendor.streamTurn(turn('grok-4.3', 'medium'), sink)
    await vendor.streamTurn(turn('grok-4.20-0309-reasoning', 'high'), sink)
    expect(seen[0].url).toBe('https://api.x.ai/v1/chat/completions')
    expect(seen.map((s) => s.body.reasoning_effort)).toEqual([undefined, 'low', 'medium', 'high', 'xhigh', 'low', 'none', 'medium', undefined])
    expect(seen.some((s) => 'reasoning' in s.body)).toBe(false)
  })

  it('用量:缓存命中读 prompt_tokens_details.cached_tokens,推理读 completion_tokens_details.reasoning_tokens,cost_in_usd_ticks 不进用量', async () => {
    const vendor = new GrokVendor('xai-test', async () => chatStream([
      OK,
      { choices: [], usage: { prompt_tokens: 200, completion_tokens: 40, total_tokens: 240, cost_in_usd_ticks: 123456, prompt_tokens_details: { text_tokens: 200, cached_tokens: 150 }, completion_tokens_details: { reasoning_tokens: 25 } } },
    ]))
    const result = await vendor.streamTurn(turn('grok-4.7'), sink)
    expect(result.usage).toEqual({ inputTokens: 200, outputTokens: 40, cachedInputTokens: 150, reasoningTokens: 25 })
  })

  it('空钥匙当场 401,不出网', async () => {
    const calls: string[] = []
    const vendor = new GrokVendor('', async (url) => {
      calls.push(String(url))
      return chatStream([OK])
    })
    const failure = await vendor.streamTurn(turn('grok-4.7'), sink).catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(ProviderHttpError)
    expect((failure as ProviderHttpError).status).toBe(401)
    expect(calls).toEqual([])
  })

  it('型号规则(xAI reasoning 页):4.5 起只能调强度关不掉、缺省高;4.3 能关缺省低;3-mini 只有低高两档;带 reasoning 字样的 4.20 两只没有档', () => {
    const thinkingOf = (id: string) => new GrokVendor('k').thinkingRules.find((rule) => rule.id.test(id))?.thinking
    expect(thinkingOf('grok-4.8')).toEqual({ levels: ['low', 'medium', 'high', 'xhigh'], default: 'high' })
    expect(thinkingOf('grok-5')).toEqual({ levels: ['low', 'medium', 'high', 'xhigh'], default: 'high' })
    expect(thinkingOf('grok-4.3-fast')).toEqual({ levels: ['off', 'low', 'medium', 'high', 'xhigh'], default: 'low' })
    expect(thinkingOf('grok-3-mini')).toEqual({ levels: ['low', 'high'], default: 'low' })
    expect(thinkingOf('grok-4.20-0309-non-reasoning')).toEqual({ levels: ['off'], default: 'off' })
    expect(thinkingOf('grok-build-0.2')).toBeUndefined()
  })
})
