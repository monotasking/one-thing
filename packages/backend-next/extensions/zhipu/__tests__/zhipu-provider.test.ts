import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS, type RequestParams } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { ZHIPU_BASE_URLS, ZhipuProvider, type ZhipuEndpoint } from '../zhipu-provider.js'

interface Captured {
  readonly url: string
  readonly body: Record<string, unknown>
}

const OK_STREAM = `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`
const ENDPOINTS = Object.keys(ZHIPU_BASE_URLS) as ZhipuEndpoint[]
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

describe('ZhipuProvider', () => {
  it('两档的模型表:id 唯一、思考档位是 THINKING_LEVELS 的子集且含缺省、单价非负;编程套餐单价记 0;一律只收文字', () => {
    for (const endpoint of ENDPOINTS) {
      const models = new ZhipuProvider('key', endpoint).models()
      expect(models.length).toBeGreaterThan(0)
      expect(new Set(models.map((m) => m.id)).size).toBe(models.length)
      for (const model of models) {
        expect(model.thinking.levels.every((level) => THINKING_LEVELS.includes(level))).toBe(true)
        expect(model.thinking.levels).toContain(model.thinking.default)
        expect(model.pricePerMillionTokens.input).toBeGreaterThanOrEqual(0)
        expect(model.pricePerMillionTokens.output).toBeGreaterThanOrEqual(0)
        expect(model.maxOutputTokens).toBeLessThanOrEqual(model.contextWindow)
        expect(model.inputs).toEqual({ image: false, document: false })
      }
    }
    expect(new ZhipuProvider('key', 'general').models().map((m) => m.id)).toEqual(['glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-5.1', 'glm-5', 'glm-4.7', 'glm-4.7-flash', 'glm-4.6'])
    const coding = new ZhipuProvider('key', 'coding').models()
    expect(coding.map((m) => m.id)).toEqual(['glm-5.3', 'glm-5.3-highspeed', 'glm-5.3-flash'])
    expect(coding.every((m) => m.pricePerMillionTokens.input === 0 && m.pricePerMillionTokens.output === 0)).toBe(true)
  })

  it('思考(智谱「对话补全」参考:reasoning_effort 只在 GLM-5.2 起支持,缺省 max):缺省档位什么都不发;glm-5.2 能关,开着的两档发 thinking enabled 加 reasoning_effort high / max,关发 disabled;glm-5.3 一族强制思考,低中高发 enabled 加 low / high / max,选 off 夹到 low;5.1 及更早只有开关,不发 reasoning_effort', async () => {
    const captured: Captured[] = []
    const provider = new ZhipuProvider('key', 'general', capturing(captured))
    await provider.streamTurn(request('glm-5.2'), sink)
    await provider.streamTurn(request('glm-5.2', { thinking: 'high' }), sink)
    await provider.streamTurn(request('glm-5.2', { thinking: 'medium' }), sink)
    await provider.streamTurn(request('glm-5.2', { thinking: 'off' }), sink)
    await provider.streamTurn(request('glm-5.3', { thinking: 'low' }), sink)
    await provider.streamTurn(request('glm-5.3-flash', { thinking: 'off' }), sink)
    await provider.streamTurn(request('glm-5.1', { thinking: 'high' }), sink)
    expect(captured.map((c) => [c.body.thinking, c.body.reasoning_effort])).toEqual([
      [undefined, undefined],
      [{ type: 'enabled' }, 'max'],
      [{ type: 'enabled' }, 'high'],
      [{ type: 'disabled' }, undefined],
      [{ type: 'enabled' }, 'low'],
      [{ type: 'enabled' }, 'low'],
      [{ type: 'enabled' }, undefined],
    ])
    expect(provider.model('glm-5.2')?.thinking).toEqual({ levels: ['off', 'medium', 'high'], default: 'high' })
    expect(provider.model('glm-5.3')?.thinking).toEqual({ levels: ['low', 'medium', 'high'], default: 'high' })
    expect(provider.model('glm-5.1')?.thinking).toEqual({ levels: ['off', 'high'], default: 'high' })
  })

  it('型号规则:现拉回来、资料表里没有的 GLM 新型号按家族认档', () => {
    const thinkingOf = (id: string) => new ZhipuProvider('key', 'general').thinkingRules.find((rule) => rule.id.test(id))?.thinking
    expect(thinkingOf('glm-5.4')).toEqual({ levels: ['low', 'medium', 'high'], default: 'high' })
    expect(thinkingOf('glm-6-air')).toEqual({ levels: ['low', 'medium', 'high'], default: 'high' })
    expect(thinkingOf('glm-5.2-fast-preview')).toEqual({ levels: ['off', 'medium', 'high'], default: 'high' })
    expect(thinkingOf('glm-5-turbo')).toEqual({ levels: ['off', 'high'], default: 'high' })
    expect(thinkingOf('glm-4.5v')).toEqual({ levels: ['off', 'high'], default: 'high' })
    expect(thinkingOf('glm-z1-air')).toEqual({ levels: ['high'], default: 'high' })
    expect(thinkingOf('glm-4-plus')).toBeUndefined()
  })

  it('带回思考:按量档只带最后一条用户消息之后的(交错式思考 + 工具时必须回传);编程套餐档保留式思考缺省开着,每一轮都带(上一轮的也带)', () => {
    expect(assistantReasoning(new ZhipuProvider('key', 'general').encode(toolLoopRequest('glm-5.2')))).toEqual([undefined, '本轮第一步的思考', '本轮第二步的思考'])
    expect(assistantReasoning(new ZhipuProvider('key', 'general').encode(toolLoopRequest('glm-5.3')))).toEqual([undefined, '本轮第一步的思考', '本轮第二步的思考'])
    expect(assistantReasoning(new ZhipuProvider('key', 'coding').encode(toolLoopRequest('glm-5.3')))).toEqual(['上一轮的思考', '本轮第一步的思考', '本轮第二步的思考'])
  })

  it('用量照 OpenAI Chat 的字段读:缓存命中在 prompt_tokens_details.cached_tokens,推理在 completion_tokens_details.reasoning_tokens', async () => {
    const usage = (await new ZhipuProvider('key', 'general', capturing([], usageStream({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 64 }, completion_tokens_details: { reasoning_tokens: 2 } }))).streamTurn(request('glm-5.2'), sink)).usage
    expect(usage).toEqual({ inputTokens: 100, outputTokens: 5, cachedInputTokens: 64, reasoningTokens: 2 })
  })

  it('端点档位决定请求地址:general 按量、coding 编程套餐', async () => {
    const urls: string[] = []
    for (const endpoint of ENDPOINTS) {
      const captured: Captured[] = []
      await new ZhipuProvider('key', endpoint, capturing(captured)).streamTurn(request('glm-5.3'), sink)
      urls.push(captured[0]!.url)
    }
    expect(urls).toEqual(['https://open.bigmodel.cn/api/paas/v4/chat/completions', 'https://open.bigmodel.cn/api/coding/paas/v4/chat/completions'])
  })

  it('models.dev 里的服务商 id 随档位换:按量 zhipuai、编程套餐 zhipuai-coding-plan', () => {
    expect((['general', 'coding'] as const).map((tier) => new ZhipuProvider('k', tier).modelsDevProvider)).toEqual(['zhipuai', 'zhipuai-coding-plan'])
  })
})
