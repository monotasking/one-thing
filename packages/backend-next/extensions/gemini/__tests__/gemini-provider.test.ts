import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS } from '@onething/contract/stages'
import { GeminiVendor } from '../gemini-provider.js'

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

  it('2.5 系列发 thinkingBudget、3.x 发 thinkingLevel', () => {
    const provider = new GeminiVendor('key')
    const thinkingOf = (modelId: string) => provider.encode({ modelId, system: '', tools: [], params: { thinking: 'high' }, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }] }).config?.thinkingConfig
    expect(thinkingOf('gemini-2.5-flash')).toEqual({ includeThoughts: true, thinkingBudget: 24_576 })
    expect(thinkingOf('gemini-3.1-pro-preview')).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' })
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
})
