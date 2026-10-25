import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@onething/backend-next/extension'
import { mergedModels } from '../model-list-merge.js'

const CATALOG: readonly ModelInfo[] = [
  { id: 'thinker', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 8 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
  { id: 'retired', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 1, output: 1 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } },
]

describe('拉回来的与资料表合并', () => {
  it('表里有的留着表里的思考档与收不收图,厂商给了上下文、输出上限、单价就用它给的;表里没有的照样列出,缺的几格用缺省并记在 estimated;重复的只留一条;表里有、厂商没列的不列;表里的排前面(按表的顺序),新的按 id 排', () => {
    const merged = mergedModels(CATALOG, [
      { id: 'zeta-new' },
      { id: 'thinker', contextWindow: 1_000_000, pricePerMillionTokens: { input: 2, output: 9 } },
      { id: 'alpha-new', contextWindow: 32_000, maxOutputTokens: 4_000, inputs: { image: true, document: false }, thinking: { levels: ['low', 'high'], default: 'high' } },
      { id: 'alpha-new' },
    ])
    expect(merged.map((model) => model.id)).toEqual(['thinker', 'alpha-new', 'zeta-new'])
    expect(merged[0]).toEqual({ ...CATALOG[0], contextWindow: 1_000_000, pricePerMillionTokens: { input: 2, output: 9 } })
    expect(merged[1]).toEqual({ id: 'alpha-new', contextWindow: 32_000, maxOutputTokens: 4_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['low', 'high'], default: 'high' }, inputs: { image: true, document: false }, estimated: ['price'] })
    expect(merged[2]).toEqual({ id: 'zeta-new', contextWindow: 128_000, maxOutputTokens: 8_192, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false }, estimated: ['contextWindow', 'maxOutputTokens', 'price'] })
  })
})
