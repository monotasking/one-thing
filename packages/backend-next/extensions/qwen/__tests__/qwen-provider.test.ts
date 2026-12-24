import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS, type RequestParams } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { QWEN_BASE_URLS, QwenProvider, type QwenEndpoint } from '../qwen-provider.js'

interface Captured {
  readonly url: string
  readonly body: Record<string, unknown>
}

const OK_STREAM = `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`
const ENDPOINTS = Object.keys(QWEN_BASE_URLS) as QwenEndpoint[]
const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }

function capturing(captured: Captured[], stream: string = OK_STREAM): typeof fetch {
  return async (input, init) => {
    captured.push({ url: input instanceof Request ? input.url : String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    return new Response(stream, { status: 200 })
  }
}

function request(modelId: string, params: RequestParams = {}): ProviderStreamRequest {
  return { modelId, system: '', tools: [], params, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }] }
}

function usageStream(usage: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`
}

function toolLoopRequest(modelId: string): ProviderStreamRequest {
  return {
    modelId, system: '', tools: [], params: {}, signal: new AbortController().signal,
    messages: [
      { id: 'u1', role: 'user', content: [{ kind: 'text', text: '第一问' }] },
      { id: 'a1', role: 'assistant', content: [{ kind: 'reasoning', text: '上一轮的思考' }, { kind: 'text', text: '上一轮的回答' }] },
      { id: 'u2', role: 'user', content: [{ kind: 'text', text: '第二问' }] },
      {
        id: 'a2',
        role: 'assistant',
        content: [
          { kind: 'reasoning', text: '本轮第一步的思考' },
          { kind: 'tool_use', id: 'call-1', name: 'fs_read', input: { path: 'a.txt' } },
          { kind: 'tool_result', toolUseId: 'call-1', content: '文件内容', isError: false },
          { kind: 'reasoning', text: '本轮第二步的思考' },
          { kind: 'text', text: '本轮的回答' },
        ],
      },
    ],
  }
}

function assistantReasoning(body: Record<string, unknown>): unknown[] {
  return (body.messages as Array<Record<string, unknown>>).filter((message) => message.role === 'assistant').map((message) => message.reasoning_content)
}

describe('QwenProvider', () => {
  it('三档的模型表:id 唯一、思考档位是 THINKING_LEVELS 的子集且含缺省、单价非负;国内与海外按量同一批型号、单价不同,Coding Plan 另一张且单价记 0', () => {
    for (const endpoint of ENDPOINTS) {
      const models = new QwenProvider('key', endpoint).models()
      expect(models.length).toBeGreaterThan(0)
      expect(new Set(models.map((m) => m.id)).size).toBe(models.length)
      for (const model of models) {
        expect(model.thinking.levels.every((level) => THINKING_LEVELS.includes(level))).toBe(true)
        expect(model.thinking.levels).toContain(model.thinking.default)
        expect(model.pricePerMillionTokens.input).toBeGreaterThanOrEqual(0)
        expect(model.pricePerMillionTokens.output).toBeGreaterThanOrEqual(0)
        expect(model.maxOutputTokens).toBeLessThanOrEqual(model.contextWindow)
      }
    }
    const cn = new QwenProvider('key', 'cn').models()
    const intl = new QwenProvider('key', 'intl').models()
    expect(cn.map((m) => m.id)).toEqual(['qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-max', 'qwen3.7-plus', 'qwen3.7-flash', 'qwen3-max', 'qwen3-coder-plus'])
    expect(intl.map((m) => m.id)).toEqual(cn.map((m) => m.id))
    expect(intl.find((m) => m.id === 'qwen3.8-max')?.pricePerMillionTokens).toEqual({ input: 2, output: 6, cacheRead: 0.25, cacheWrite: 2.5 })
    const coding = new QwenProvider('key', 'coding').models()
    expect(coding.map((m) => m.id)).toEqual(['qwen3.7-plus', 'qwen3.6-plus', 'qwen3.5-plus', 'qwen3-max-2026-01-23', 'qwen3-coder-plus', 'qwen3-coder-next'])
    expect(coding.every((m) => m.pricePerMillionTokens.input === 0 && m.pricePerMillionTokens.output === 0)).toBe(true)
  })

  it('思考:缺省档位什么都不发;qwen3.8-max 的 low / medium / high 发 enable_thinking 加 reasoning_effort low / medium / xhigh,off 只发 enable_thinking: false;开关型只发 enable_thinking;不思考的型号什么都不发;从不发 thinking_budget', async () => {
    const captured: Captured[] = []
    const provider = new QwenProvider('key', 'cn', capturing(captured))
    await provider.streamTurn(request('qwen3.8-max'), sink)
    await provider.streamTurn(request('qwen3.8-max', { thinking: 'low' }), sink)
    await provider.streamTurn(request('qwen3.8-max', { thinking: 'medium' }), sink)
    await provider.streamTurn(request('qwen3.8-max', { thinking: 'xhigh' }), sink)
    await provider.streamTurn(request('qwen3.8-max', { thinking: 'off' }), sink)
    await provider.streamTurn(request('qwen3.7-plus'), sink)
    await provider.streamTurn(request('qwen3.7-plus', { thinking: 'on' }), sink)
    await provider.streamTurn(request('qwen3.7-plus', { thinking: 'off' }), sink)
    await provider.streamTurn(request('qwen3-max'), sink)
    await provider.streamTurn(request('qwen3-max', { thinking: 'on' }), sink)
    await provider.streamTurn(request('qwen3-coder-plus', { thinking: 'high' }), sink)
    expect(captured.map((c) => [c.body.enable_thinking, c.body.reasoning_effort])).toEqual([
      [undefined, undefined],
      [true, 'low'],
      [true, 'medium'],
      [true, 'xhigh'],
      [false, undefined],
      [undefined, undefined],
      [true, undefined],
      [false, undefined],
      [undefined, undefined],
      [true, undefined],
      [undefined, undefined],
    ])
    expect(captured.some((c) => 'thinking_budget' in c.body || 'thinking' in c.body)).toBe(false)
    expect(provider.model('qwen3.8-max')?.thinking).toEqual({ levels: ['off', 'low', 'medium', 'xhigh'], default: 'xhigh' })
    expect(provider.model('qwen3.7-plus')?.thinking).toEqual({ levels: ['off', 'on'], default: 'on' })
    expect(provider.model('qwen3-max')?.thinking).toEqual({ levels: ['off', 'on'], default: 'off' })
  })

  it('qwen3.8 一族(max、flash、27b 这几只,百炼「深度思考」页:通过 reasoning_effort 调节思考力度)都分 low / medium / xhigh;型号规则认得现拉回来的新型号', async () => {
    const captured: Captured[] = []
    const provider = new QwenProvider('key', 'cn', capturing(captured))
    await provider.streamTurn(request('qwen3.8-flash', { thinking: 'medium' }), sink)
    expect([captured[0].body.enable_thinking, captured[0].body.reasoning_effort]).toEqual([true, 'medium'])
    const thinkingOf = (id: string) => provider.thinkingRules.find((rule) => rule.id.test(id))?.thinking
    expect(thinkingOf('qwen3.8-27b')).toEqual({ levels: ['off', 'low', 'medium', 'xhigh'], default: 'xhigh' })
    expect(thinkingOf('qwen3.9-plus')).toEqual({ levels: ['off', 'low', 'medium', 'xhigh'], default: 'xhigh' })
    expect(thinkingOf('qwen3.8-2.4t-a95b')).toEqual({ levels: ['low', 'medium', 'xhigh'], default: 'xhigh' })
    expect(thinkingOf('qwen3.7-max-preview')).toEqual({ levels: ['on'], default: 'on' })
    expect(thinkingOf('qwen3.6-flash')).toEqual({ levels: ['off', 'on'], default: 'on' })
    expect(thinkingOf('qwen-plus')).toEqual({ levels: ['off', 'on'], default: 'off' })
    expect(thinkingOf('qwen3-235b-a22b-thinking-2507')).toEqual({ levels: ['on'], default: 'on' })
    expect(thinkingOf('qwen3-235b-a22b-instruct-2507')).toEqual({ levels: ['off'], default: 'off' })
    expect(thinkingOf('qwen3-coder-flash')).toEqual({ levels: ['off'], default: 'off' })
    expect(thinkingOf('qwen3-32b')).toEqual({ levels: ['off', 'on'], default: 'on' })
    expect(thinkingOf('qwen4-max')).toEqual({ levels: ['off', 'low', 'high', 'xhigh'], default: 'high' })
  })

  it('带回思考:qwen3.8-max 与 qwen3.8-flash 每一轮的助手思考都带(上一轮的也带);别的型号一条都不带', () => {
    for (const endpoint of ['cn', 'intl'] as const) {
      const provider = new QwenProvider('key', endpoint)
      expect(assistantReasoning(provider.encode(toolLoopRequest('qwen3.8-max')))).toEqual(['上一轮的思考', '本轮第一步的思考', '本轮第二步的思考'])
      expect(assistantReasoning(provider.encode(toolLoopRequest('qwen3.8-flash')))).toEqual(['上一轮的思考', '本轮第一步的思考', '本轮第二步的思考'])
      expect(assistantReasoning(provider.encode(toolLoopRequest('qwen3.7-plus')))).toEqual([undefined, undefined, undefined])
    }
    expect(assistantReasoning(new QwenProvider('key', 'coding').encode(toolLoopRequest('qwen3.7-plus')))).toEqual([undefined, undefined, undefined])
  })

  it('缓存命中先读 prompt_tokens_details.cached_tokens,没有再读顶层 cached_tokens', async () => {
    const usageOf = async (usage: Record<string, unknown>) => (await new QwenProvider('key', 'cn', capturing([], usageStream(usage))).streamTurn(request('qwen3.7-plus'), sink)).usage
    expect(await usageOf({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 30 }, cached_tokens: 99 })).toEqual({ inputTokens: 100, outputTokens: 5, cachedInputTokens: 30 })
    expect(await usageOf({ prompt_tokens: 100, completion_tokens: 5, cached_tokens: 12, completion_tokens_details: { reasoning_tokens: 3 } })).toEqual({ inputTokens: 100, outputTokens: 5, cachedInputTokens: 12, reasoningTokens: 3 })
    expect(await usageOf({ prompt_tokens: 100, completion_tokens: 5 })).toEqual({ inputTokens: 100, outputTokens: 5 })
  })

  it('端点档位决定请求地址:cn 国内版按量、intl 海外版按量、coding 国内版 Coding Plan', async () => {
    const urls: string[] = []
    for (const endpoint of ENDPOINTS) {
      const captured: Captured[] = []
      await new QwenProvider('key', endpoint, capturing(captured)).streamTurn(request('qwen3.7-plus'), sink)
      urls.push(captured[0]!.url)
    }
    expect(urls).toEqual(['https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions', 'https://coding.dashscope.aliyuncs.com/v1/chat/completions'])
  })

  it('models.dev 里的服务商 id 随档位换:国内 alibaba-cn、海外 alibaba、Coding Plan alibaba-coding-plan-cn;models.dev 说有思考预算的混合型号低、中两档另发 thinking_budget,高不限', async () => {
    expect((['cn', 'intl', 'coding'] as const).map((tier) => new QwenProvider('k', tier).modelsDevProvider)).toEqual(['alibaba-cn', 'alibaba', 'alibaba-coding-plan-cn'])
    const captured: Captured[] = []
    const provider = new QwenProvider('key', 'cn', capturing(captured))
    provider.adoptModelList([{ id: 'qwen3.7-plus', contextWindow: 1_000_000, maxOutputTokens: 64_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: false } }])
    for (const level of ['low', 'medium', 'high', 'off'] as const) await provider.streamTurn(request('qwen3.7-plus', { thinking: level }), sink)
    expect(captured.map((c) => [c.body.enable_thinking, c.body.thinking_budget, c.body.reasoning_effort])).toEqual([[true, 4_096, undefined], [true, 16_384, undefined], [true, undefined, undefined], [false, undefined, undefined]])
  })
})
