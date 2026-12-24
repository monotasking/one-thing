import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS } from '@onething/contract/stages'
import { GEMINI_THINKING_BUDGETS, GeminiVendor } from '../gemini-provider.js'

describe('GeminiVendor 的模型表', () => {
  const models = new GeminiVendor('key').models()

  it('id 唯一;每只模型的档位都是合法档位、不重复且含缺省档;上下文、输出上限与两个单价都是正数', () => {
    expect(new Set(models.map((m) => m.id)).size).toBe(models.length)
    for (const model of models) {
      expect(model.thinking.levels.length).toBeGreaterThan(0)
      expect(new Set(model.thinking.levels).size).toBe(model.thinking.levels.length)
      for (const level of model.thinking.levels) expect(THINKING_LEVELS).toContain(level)
      expect(model.thinking.levels).toContain(model.thinking.default)
      for (const value of [model.contextWindow, model.maxOutputTokens, model.pricePerMillionTokens.input, model.pricePerMillionTokens.output]) {
        expect(Number.isFinite(value)).toBe(true)
        expect(value).toBeGreaterThan(0)
      }
    }
  })

  it('关不掉思考的(3.x 与 2.5-pro)档位里没有 off;能关的 2.5 flash 两只有 off', () => {
    const levelsOf = (id: string) => models.find((m) => m.id === id)?.thinking.levels
    for (const id of ['gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro']) expect(levelsOf(id)).not.toContain('off')
    for (const id of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) expect(levelsOf(id)).toContain('off')
  })

  it('2.5 系列发 thinkingBudget(官方 OpenAI 兼容页的换算:低 1024、中 8192、高 24576,关 = 0,能关的只有 flash 两只)、3.x 发 thinkingLevel;没选档位时缺省会想的只带 includeThoughts', () => {
    const provider = new GeminiVendor('key')
    const thinkingOf = (modelId: string, thinking?: 'off' | 'low' | 'medium' | 'high') => provider.encode({ modelId, system: '', tools: [], params: thinking === undefined ? {} : { thinking }, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }] }).config?.thinkingConfig
    expect(GEMINI_THINKING_BUDGETS).toEqual({ low: 1_024, medium: 8_192, high: 24_576 })
    expect(thinkingOf('gemini-2.5-flash', 'off')).toEqual({ thinkingBudget: 0 })
    expect(thinkingOf('gemini-2.5-flash', 'low')).toEqual({ includeThoughts: true, thinkingBudget: 1_024 })
    expect(thinkingOf('gemini-2.5-flash', 'high')).toEqual({ includeThoughts: true, thinkingBudget: 24_576 })
    expect(thinkingOf('gemini-2.5-pro', 'off')).toEqual({ includeThoughts: true, thinkingBudget: 1_024 })
    expect(thinkingOf('gemini-3.1-pro-preview', 'high')).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' })
    expect(thinkingOf('gemini-3.1-pro-preview')).toEqual({ includeThoughts: true })
    expect(thinkingOf('gemini-2.5-flash-lite')).toBeUndefined()
  })
})

describe('GeminiVendor 的模型列表', () => {
  it('GET <服务地址>/v1beta/models:去掉 models/ 前缀,inputTokenLimit / outputTokenLimit 当上下文与输出上限,不支持 generateContent 的(嵌入这类)不列;嵌入、生图、语音这类在 GEMINI_NOT_FOR_CHAT 里', async () => {
    const seen: string[] = []
    const vendor = new GeminiVendor('g-key', async (url) => {
      seen.push(String(url))
      return new Response(JSON.stringify({ models: [
        { name: 'models/gemini-3-flash-preview', inputTokenLimit: 1_048_576, outputTokenLimit: 65_536, supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/gemini-4-preview', inputTokenLimit: 2_000_000, outputTokenLimit: 100_000, supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-005', inputTokenLimit: 2_048, outputTokenLimit: 1, supportedGenerationMethods: ['embedContent'] },
      ] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }, 'http://gemini-relay.invalid/')
    expect(await vendor.listModels(new AbortController().signal)).toEqual([
      { id: 'gemini-3-flash-preview', contextWindow: 1_048_576, maxOutputTokens: 65_536 },
      { id: 'gemini-4-preview', contextWindow: 2_000_000, maxOutputTokens: 100_000 },
    ])
    expect(seen[0]).toMatch(/^http:\/\/gemini-relay\.invalid\/v1beta\/models\?pageSize=1000/)
    expect(['gemini-2.5-flash-image', 'imagen-4.0-generate-001', 'gemini-2.5-flash-preview-tts', 'gemini-embedding-001'].every((id) => vendor.notForChat.some((pattern) => pattern.test(id)))).toBe(true)
    expect(vendor.notForChat.some((pattern) => pattern.test('gemini-2.5-pro'))).toBe(false)
  })

  it('列表里每型的 thinking 是厂商说的会不会想,照实交出(哪几档、能不能关留给下面几层);型号规则按家族认档', async () => {
    const vendor = new GeminiVendor('g-key', async () => new Response(JSON.stringify({ models: [
      { name: 'models/gemini-2.5-flash-preview-09', thinking: true, supportedActions: ['generateContent'] },
      { name: 'models/gemini-3-pro-preview', thinking: true, supportedActions: ['generateContent'] },
      { name: 'models/gemini-9-ultra', thinking: true, supportedActions: ['generateContent'] },
      { name: 'models/learnlm-9', thinking: true, supportedActions: ['generateContent'] },
      { name: 'models/gemma-9', thinking: false, supportedActions: ['generateContent'] },
      { name: 'models/gemini-2.0-flash', supportedActions: ['generateContent'] },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const listed = await vendor.listModels(new AbortController().signal)
    const thinkingOf = (id: string) => listed.find((one) => one.id === id)?.thinking
    expect(thinkingOf('gemini-2.5-flash-preview-09')).toEqual({ thinks: true })
    expect(thinkingOf('learnlm-9')).toEqual({ thinks: true })
    expect(thinkingOf('gemma-9')).toEqual({ thinks: false })
    expect(thinkingOf('gemini-2.0-flash')).toBeUndefined()
    const ruled = (id: string) => vendor.thinkingRules.find((rule) => rule.id.test(id))?.thinking
    expect(ruled('gemini-2.5-flash-preview-09')).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'medium' })
    expect(ruled('gemini-3-pro-preview')).toEqual({ levels: ['low', 'high'], default: 'high' })
    expect(ruled('gemini-3.6-flash')).toEqual({ levels: ['minimal', 'low', 'medium', 'high'], default: 'high' })
    expect(ruled('gemini-3.8-flash')).toEqual({ levels: ['low', 'medium', 'high'], default: 'high' })
    expect(ruled('gemini-4-neon')).toEqual({ levels: ['low', 'medium', 'high', 'xhigh'], default: 'high' })
    expect(ruled('gemini-4-carbon')).toEqual({ levels: ['low', 'medium', 'high'], default: 'medium' })
    expect(ruled('gemini-9-ultra')).toEqual({ levels: ['low', 'medium', 'high'], default: 'high' })
    expect(ruled('learnlm-9')).toBeUndefined()
  })
})
