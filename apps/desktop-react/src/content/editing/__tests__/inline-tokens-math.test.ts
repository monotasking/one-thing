import { describe, expect, it } from 'vitest'
import { analyzeUnit } from '../inline-tokens'
import type { Unit } from '../units'


const para: Unit = { type: 'para', start: 0, end: 0 }

function coversEveryChar(value: string): boolean {
  const analysis = analyzeUnit(para, value)
  let at = 0
  for (const token of analysis.tokens) {
    if (token.from !== at) return false
    at = token.to
  }
  return at === value.length
}

describe('编辑器遇到公式节点', () => {
  it('行内公式:原样当文字,一个记号都不认', () => {
    const analysis = analyzeUnit(para, '设 $x^2$ 为解')
    expect(analysis.tokens.every((token) => token.kind === 'text')).toBe(true)
    expect(analysis.groups).toEqual([])
  })

  it('TeX 定界符那一形同样不炸', () => {
    expect(() => analyzeUnit(para, String.raw`见 \(x\) 处`)).not.toThrow()
  })

  it('块公式(段落里写成一行的 $$x$$)也只是文字', () => {
    const analysis = analyzeUnit(para, '$$x$$')
    expect(analysis.tokens.map((token) => token.kind)).toEqual(['text'])
  })

  it('不变量:切分逐字覆盖原文,一个字符不多不少', () => {
    for (const value of ['设 $x^2$ 为解', String.raw`见 \(x\) 处`, '$$x$$', '花了 $5 和 $10']) {
      expect(coversEveryChar(value), value).toBe(true)
    }
  })

  it('公式旁边的粗体照旧认得出来 —— 这条改动没有把别的记号一起吃掉', () => {
    const analysis = analyzeUnit(para, '**粗** 与 $x$')
    expect(analysis.groups.map((group) => group.kind)).toEqual(['strong'])
  })
})
