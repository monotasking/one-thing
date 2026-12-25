import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS, type RequestParams } from '@onething/contract/stages'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { KIMI_BASE_URLS, KimiProvider, type KimiEndpoint } from '../kimi-provider.js'

interface Captured {
  readonly url: string
  readonly body: Record<string, unknown>
}

const OK_STREAM = `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`
const ENDPOINTS = Object.keys(KIMI_BASE_URLS) as KimiEndpoint[]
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

describe('KimiProvider', () => {
  it('三档的模型表:id 唯一、思考档位是 THINKING_LEVELS 的子集且含缺省、单价非负;开放平台两档同一张表,编程套餐另一张且单价记 0', () => {
    for (const endpoint of ENDPOINTS) {
      const models = new KimiProvider('key', endpoint).models()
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
    expect(new KimiProvider('key', 'cn').models().map((m) => m.id)).toEqual(['kimi-k3', 'kimi-k2.6', 'kimi-k2.7-code', 'kimi-k2.7-code-highspeed'])
    expect(new KimiProvider('key', 'global').models()).toEqual(new KimiProvider('key', 'cn').models())
    const coding = new KimiProvider('key', 'coding').models()
    expect(coding.map((m) => m.id)).toEqual(['k3', 'k3-256k', 'kimi-for-coding', 'kimi-for-coding-highspeed'])
    expect(coding.every((m) => m.pricePerMillionTokens.input === 0 && m.pricePerMillionTokens.output === 0)).toBe(true)
  })

  it('思考:kimi-k2.6 缺省档位什么都不发,on 发 enabled、off 发 disabled,low / medium 都算开着;kimi-k3 只发 reasoning_effort(low / high / max 原样发,缺省不发,选 off 按最近的档算 low);总在思考的型号只有一档,选什么都不发', async () => {
    const captured: Captured[] = []
    const provider = new KimiProvider('key', 'cn', capturing(captured))
    await provider.streamTurn(request('kimi-k2.6'), sink)
    await provider.streamTurn(request('kimi-k2.6', { thinking: 'on' }), sink)
    await provider.streamTurn(request('kimi-k2.6', { thinking: 'off' }), sink)
    await provider.streamTurn(request('kimi-k2.6', { thinking: 'low' }), sink)
    await provider.streamTurn(request('kimi-k2.6', { thinking: 'medium' }), sink)
    await provider.streamTurn(request('kimi-k3'), sink)
    await provider.streamTurn(request('kimi-k3', { thinking: 'low' }), sink)
    await provider.streamTurn(request('kimi-k3', { thinking: 'high' }), sink)
    await provider.streamTurn(request('kimi-k3', { thinking: 'max' }), sink)
    await provider.streamTurn(request('kimi-k3', { thinking: 'off' }), sink)
    await provider.streamTurn(request('kimi-k2.7-code', { thinking: 'off' }), sink)
    expect(captured.map((c) => [c.body.thinking, c.body.reasoning_effort])).toEqual([
      [undefined, undefined],
      [{ type: 'enabled' }, undefined],
      [{ type: 'disabled' }, undefined],
      [{ type: 'enabled' }, undefined],
      [{ type: 'enabled' }, undefined],
      [undefined, undefined],
      [undefined, 'low'],
      [undefined, 'high'],
      [undefined, 'max'],
      [undefined, 'low'],
      [undefined, undefined],
    ])
    expect(provider.model('kimi-k2.6')?.thinking).toEqual({ levels: ['off', 'on'], default: 'on' })
    expect(provider.model('kimi-k3')?.thinking).toEqual({ levels: ['low', 'high', 'max'], default: 'max' })
    expect(provider.model('kimi-k2.7-code')?.thinking).toEqual({ levels: ['on'], default: 'on' })
  })

  it('型号规则与列表:list-models 的 supports_reasoning 照实交出会不会想(哪几档留给下面几层);规则认得 K3 一代分 low / high / max、K2.6 起只有开关、code 与套餐常开', async () => {
    const provider = new KimiProvider('key', 'cn', async () => new Response(JSON.stringify({ object: 'list', data: [
      { id: 'kimi-k3.1-pro', object: 'model', context_length: 1_048_576, supports_reasoning: true },
      { id: 'kimi-k2.8', object: 'model', supports_reasoning: true },
      { id: 'kimi-latest', object: 'model', supports_reasoning: false },
      { id: 'kimi-mystery', object: 'model', supports_reasoning: true },
      { id: 'kimi-k2.9-code', object: 'model' },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const listed = await provider.listModels(new AbortController().signal)
    const thinkingOf = (id: string) => listed.find((one) => one.id === id)?.thinking
    expect(thinkingOf('kimi-k3.1-pro')).toEqual({ thinks: true })
    expect(thinkingOf('kimi-latest')).toEqual({ thinks: false })
    expect(thinkingOf('kimi-k2.9-code')).toBeUndefined()
    const ruled = (id: string) => provider.thinkingRules.find((rule) => rule.id.test(id))?.thinking
    expect(ruled('kimi-k3.1-pro')).toEqual({ levels: ['low', 'high', 'max'], default: 'max' })
    expect(ruled('kimi-k2.8')).toEqual({ levels: ['off', 'on'], default: 'on' })
    expect(ruled('kimi-k2.9-code')).toEqual({ levels: ['on'], default: 'on' })
    expect(ruled('kimi-mystery')).toBeUndefined()
  })

  it('带回思考:保留式思考始终开着的 kimi-k3、kimi-k2.7-code 一族与套餐的 k3 每一轮都带;其余型号只带最后一条用户消息之后的(本轮工具循环)', () => {
    const everyTurn = ['上一轮的思考', '本轮第一步的思考', '本轮第二步的思考']
    const thisTurn = [undefined, '本轮第一步的思考', '本轮第二步的思考']
    const cases = [['cn', 'kimi-k3', everyTurn], ['global', 'kimi-k2.7-code', everyTurn], ['cn', 'kimi-k2.7-code-highspeed', everyTurn], ['coding', 'k3', everyTurn], ['coding', 'k3-256k', everyTurn], ['cn', 'kimi-k2.6', thisTurn], ['coding', 'kimi-for-coding', thisTurn]] as const
    for (const [endpoint, modelId, expected] of cases) {
      expect(assistantReasoning(new KimiProvider('key', endpoint).encode(toolLoopRequest(modelId)))).toEqual(expected)
    }
  })

  it('temperature 一律不发,max_tokens 照发', async () => {
    const captured: Captured[] = []
    await new KimiProvider('key', 'cn', capturing(captured)).streamTurn(request('kimi-k2.6', { temperature: 0.3, maxTokens: 100 }), sink)
    expect('temperature' in captured[0]!.body).toBe(false)
    expect(captured[0]!.body.max_tokens).toBe(100)
  })

  it('缓存命中先读 usage 顶层的 cached_tokens,没有再读 prompt_tokens_details.cached_tokens', async () => {
    const usageOf = async (usage: Record<string, unknown>) => (await new KimiProvider('key', 'cn', capturing([], usageStream(usage))).streamTurn(request('kimi-k2.6'), sink)).usage
    expect(await usageOf({ prompt_tokens: 100, completion_tokens: 5, cached_tokens: 60, prompt_tokens_details: { cached_tokens: 7 } })).toEqual({ inputTokens: 100, outputTokens: 5, cachedInputTokens: 60 })
    expect(await usageOf({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 40 } })).toEqual({ inputTokens: 100, outputTokens: 5, cachedInputTokens: 40 })
    expect(await usageOf({ prompt_tokens: 100, completion_tokens: 5 })).toEqual({ inputTokens: 100, outputTokens: 5 })
  })

  it('端点档位决定请求地址:cn 国内版、global 海外版、coding 编程套餐', async () => {
    const urls: string[] = []
    for (const endpoint of ENDPOINTS) {
      const captured: Captured[] = []
      await new KimiProvider('key', endpoint, capturing(captured)).streamTurn(request('kimi-k2.6'), sink)
      urls.push(captured[0]!.url)
    }
    expect(urls).toEqual(['https://api.moonshot.cn/v1/chat/completions', 'https://api.moonshot.ai/v1/chat/completions', 'https://api.kimi.com/coding/v1/chat/completions'])
  })

  it('models.dev 里的服务商 id 随档位换:国内开放平台 moonshotai-cn、海外 moonshotai、编程套餐 kimi-code-plan-cn', () => {
    expect((['cn', 'global', 'coding'] as const).map((tier) => new KimiProvider('k', tier).modelsDevProvider)).toEqual(['moonshotai-cn', 'moonshotai', 'kimi-code-plan-cn'])
  })

  it('编程套餐说自己的 0 元是套餐内,开放平台是按量', () => {
    expect((['cn', 'global', 'coding'] as const).map((tier) => new KimiProvider('k', tier).billing)).toEqual(['metered', 'metered', 'plan'])
  })
})
