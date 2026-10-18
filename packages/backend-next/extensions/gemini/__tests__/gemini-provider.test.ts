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
