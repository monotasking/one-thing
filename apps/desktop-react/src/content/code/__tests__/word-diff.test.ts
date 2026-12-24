import { describe, expect, it } from 'vitest'
import { compareWords, pairChangedWords, tidyRanges } from '../word-diff'

const marked = (text: string, ranges: readonly (readonly [number, number])[] | undefined) => ranges?.map(([start, end]) => text.slice(start, end))

describe('改动的词', () => {
  it('只标真正不同的词,一样的括号和标点不标', () => {
    const before = "const size = height(row, 'small')"
    const after = "const size = width(row, 'large')"
    const change = compareWords(before, after)
    expect(marked(before, change?.before)).toEqual(['height', 'small'])
    expect(marked(after, change?.after)).toEqual(['width', 'large'])
  })

  it('去掉首尾空白,隔得很近的并成一段,整行都变了就不标', () => {
    expect(tidyRanges('  a = b', [[0, 3]])).toEqual([[2, 3]])
    expect(tidyRanges('one, two then something else', [[0, 3], [5, 8]])).toEqual([[0, 8]])
    expect(tidyRanges('abc def', [[0, 7]])).toEqual([])
  })

  it('改前改后按最像的一行配对,中间插进来的行不配', () => {
    const before = ['  readonly title: string', '  onClose: () => void']
    const after = ['  readonly title: Label', '  tone?: Tone', '  onClose: (why: Reason) => void']
    const paired = pairChangedWords(before, after)
    expect(marked(before[0], paired.before.get(0))).toEqual(['string'])
    expect(marked(after[0], paired.after.get(0))).toEqual(['Label'])
    expect(paired.after.has(1)).toBe(false)
    expect(marked(after[2], paired.after.get(2))).toEqual(['why: Reason'])
  })

  it('行太长或两边太多时不逐词比,照样有答案', () => {
    expect(compareWords('a b '.repeat(200), 'a c '.repeat(200))).toBeNull()
    const many = Array.from({ length: 2000 }, (_, index) => `line ${index}`)
    expect(pairChangedWords(many, many).before.size).toBe(0)
  })
})
