import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@onething/backend-next/extension'
import { SHOW_ALL_UP_TO, shownModelsOf, withDefaultModel, withModelShown } from '../provider-options-models.js'

const infos = (ids: readonly string[]): ModelInfo[] => ids.map((id) => ({ id }) as ModelInfo)
const listing = (listed: readonly string[], catalog: readonly string[]) => ({ id: 'acme', models: () => infos(listed), catalog: () => infos(catalog) })
const many = Array.from({ length: SHOW_ALL_UP_TO + 1 }, (_one, index) => `m${index}`)

describe('露面的模型', () => {
  it('没动过:一家列了很多就只勾资料表里、列表也有的那几个;资料表是空的就全勾;一个模型都没有时默认是 null', () => {
    expect(shownModelsOf(listing(many, ['m7', 'm3', 'retired']), {})).toEqual({ models: ['m7', 'm3'], defaultModel: 'm7' })
    expect(shownModelsOf(listing(many, []), {})).toEqual({ models: many, defaultModel: 'm0' })
    expect(shownModelsOf(listing([], []), {})).toEqual({ models: [], defaultModel: null })
  })

  it('勾过的型号暂时不在列表里:不列出来,名单里照旧留着,列表回来就又在', () => {
    const choice = withDefaultModel(listing(['a', 'b', 'c'], ['a']), withModelShown(listing(['a', 'b', 'c'], ['a']), {}, 'b', false), 'c')
    expect(shownModelsOf(listing(['a', 'b'], ['a']), choice)).toEqual({ models: ['a'], defaultModel: 'a' })
    const later = withModelShown(listing(['a', 'b'], ['a']), choice, 'b', true)
    expect(shownModelsOf(listing(['a', 'b', 'c'], ['a']), later)).toEqual({ models: ['a', 'b', 'c'], defaultModel: 'c' })
  })
})
