import { describe, expect, it } from 'vitest'
import type { ListedModel, ModelInfo, ThinkingRule } from '@onething/backend-next/extension'
import { mergedModels, resolvedThinking } from '../model-list-merge.js'

const CATALOG: readonly ModelInfo[] = [
  { id: 'thinker', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 8 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
  { id: 'retired', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 1, output: 1 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } },
]

describe('拉回来的与资料表合并', () => {
  it('每一格先听厂商的,厂商没给的用资料表,再没有用缺省并记在 estimated;重复的只留一条;表里有、厂商没列的不列;表里的排前面(按表的顺序),新的按 id 排', () => {
    const merged = mergedModels(CATALOG, [
      { id: 'zeta-new' },
      { id: 'thinker', contextWindow: 1_000_000, pricePerMillionTokens: { input: 2, output: 9 } },
      { id: 'alpha-new', contextWindow: 32_000, maxOutputTokens: 4_000, inputs: { image: true, document: false }, thinking: { thinks: true, graded: ['low', 'high'], default: 'high' } },
      { id: 'alpha-new' },
    ])
    expect(merged.map((model) => model.id)).toEqual(['thinker', 'alpha-new', 'zeta-new'])
    expect(merged[0]).toEqual({ ...CATALOG[0], contextWindow: 1_000_000, pricePerMillionTokens: { input: 2, output: 9 } })
    expect(merged[1]).toEqual({ id: 'alpha-new', contextWindow: 32_000, maxOutputTokens: 4_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['low', 'high'], default: 'high' }, inputs: { image: true, document: false }, estimated: ['price'] })
    expect(merged[2]).toEqual({ id: 'zeta-new', contextWindow: 128_000, maxOutputTokens: 8_192, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false }, estimated: ['contextWindow', 'maxOutputTokens', 'price'] })
  })

  it('表里有的模型也是厂商先说:厂商说了会想、有哪几档,就盖过表里写的档;收不收图也一样', () => {
    const merged = mergedModels(CATALOG, [{ id: 'thinker', thinking: { thinks: true, graded: ['low', 'high'] }, inputs: { image: false, document: false } }])
    expect(merged[0].thinking).toEqual({ levels: ['low', 'high'], default: 'high' })
    expect(merged[0].inputs).toEqual({ image: false, document: false })
  })

  it('一次收几张图:接口列表先说,再听 models.dev 与资料表;谁都没说就不写这一格', () => {
    const catalog = [{ ...CATALOG[0], maxImages: 5 }]
    expect(mergedModels(catalog, [{ id: 'thinker' }])[0].maxImages).toBe(5)
    expect(mergedModels(catalog, [{ id: 'thinker', maxImages: 3 }])[0].maxImages).toBe(3)
    expect(mergedModels(CATALOG, [{ id: 'thinker' }])[0]).not.toHaveProperty('maxImages')
  })

  it('四层次序:厂商接口 → models.dev → 资料表 → 家族规则 → 缺省,每一格各自往下找', () => {
    const rules: ThinkingRule[] = [{ id: /^family-/, thinking: { levels: ['off', 'high'], default: 'high' } }]
    const reference = new Map<string, ListedModel>([
      ['thinker', { id: 'thinker', contextWindow: 500_000, pricePerMillionTokens: { input: 3, output: 12 }, thinking: { thinks: true, graded: ['low', 'medium', 'high'], switchable: true } }],
      ['family-x', { id: 'family-x', maxOutputTokens: 64_000, thinking: { thinks: true, graded: ['low', 'medium', 'high'] } }],
      ['dev-only', { id: 'dev-only', contextWindow: 200_000, maxOutputTokens: 32_000, pricePerMillionTokens: { input: 0.5, output: 1.5 }, thinking: { thinks: true, graded: ['low', 'high'] }, inputs: { image: true, document: true } }],
    ])
    const merged = mergedModels(CATALOG, [{ id: 'thinker', contextWindow: 900_000 }, { id: 'family-x' }, { id: 'dev-only' }], rules, (id) => reference.get(id))
    const byId = new Map(merged.map((model) => [model.id, model]))
    expect(byId.get('thinker')).toEqual({ id: 'thinker', contextWindow: 900_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 3, output: 12 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } })
    expect(byId.get('family-x')).toEqual({ id: 'family-x', contextWindow: 128_000, maxOutputTokens: 64_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'high' }, inputs: { image: false, document: false }, estimated: ['contextWindow', 'price'] })
    expect(byId.get('dev-only')).toEqual({ id: 'dev-only', contextWindow: 200_000, maxOutputTokens: 32_000, pricePerMillionTokens: { input: 0.5, output: 1.5 }, thinking: { levels: ['low', 'high'], default: 'high' }, inputs: { image: true, document: true } })
  })

  it('表里没有、厂商与 models.dev 也没说会不会想的新型号,按那一家声明的型号规则认档:第一条对上的算数;规则一条都对不上的才是不思考', () => {
    const rules: ThinkingRule[] = [
      { id: /^family-x-pro/, thinking: { levels: ['low', 'high'], default: 'high' } },
      { id: /^family-x/, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' } },
    ]
    const merged = mergedModels(CATALOG, [
      { id: 'family-x-pro-9' },
      { id: 'family-x-lite-2' },
      { id: 'family-x-said', thinking: { thinks: false } },
      { id: 'stranger-1' },
    ], rules)
    const thinkingOf = (id: string) => merged.find((model) => model.id === id)?.thinking
    expect(thinkingOf('family-x-pro-9')).toEqual({ levels: ['low', 'high'], default: 'high' })
    expect(thinkingOf('family-x-lite-2')).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'medium' })
    expect(thinkingOf('family-x-said')).toEqual({ levels: ['off'], default: 'off' })
    expect(thinkingOf('stranger-1')).toEqual({ levels: ['off'], default: 'off' })
  })
})

describe('思考档一层一层拼', () => {
  it('会不会想、有哪几档、能不能关、缺省档各自往下找:上一层没说的听下一层;能不能关谁都没说就是不能关;缺省档谁都没说取中档(没有中档取最高)', () => {
    expect(resolvedThinking([{ thinks: true, graded: ['low', 'medium', 'high'] }, undefined, { thinks: true, graded: ['high'], switchable: true, default: 'off' }])).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'off' })
    expect(resolvedThinking([{ thinks: true }, { thinks: true, graded: ['low', 'high'] }])).toEqual({ levels: ['low', 'high'], default: 'high' })
    expect(resolvedThinking([{ thinks: true, graded: ['minimal', 'low', 'high', 'xhigh', 'max'], switchable: true }])).toEqual({ levels: ['off', 'minimal', 'low', 'high', 'xhigh', 'max'], default: 'high' })
    expect(resolvedThinking([{ thinks: true, graded: ['low', 'medium', 'high'], switchable: true }, { thinks: true, switchable: true, default: 'on' }])).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'high' })
    expect(resolvedThinking([{ thinks: true, switchable: true }])).toEqual({ levels: ['off', 'on'], default: 'on' })
    expect(resolvedThinking([{ thinks: true, graded: ['low', 'medium', 'high'] }])).toEqual({ levels: ['low', 'medium', 'high'], default: 'medium' })
    expect(resolvedThinking([{ thinks: true }])).toEqual({ levels: ['on'], default: 'on' })
    expect(resolvedThinking([{ thinks: true, switchable: false }, { thinks: true, switchable: true }])).toEqual({ levels: ['on'], default: 'on' })
  })

  it('上层说不想就不想;上层说会想时,下层「不思考」的表不算数(它的「能关」也不算)', () => {
    expect(resolvedThinking([{ thinks: false }, { thinks: true, graded: ['low'] }])).toEqual({ levels: ['off'], default: 'off' })
    expect(resolvedThinking([{ thinks: true }, { thinks: false }])).toEqual({ levels: ['on'], default: 'on' })
    expect(resolvedThinking([undefined, undefined])).toEqual({ levels: ['off'], default: 'off' })
  })
})
