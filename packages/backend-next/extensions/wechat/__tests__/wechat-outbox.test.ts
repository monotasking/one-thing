import { describe, expect, it } from 'vitest'
import { WECHAT_SEGMENT_CHARS, splitText } from '../wechat-outbox.js'

describe('回复分段 splitText', () => {
  it('不超过 2000 字原样一段;正好 2000 字也是一段;空白段不发', () => {
    expect(splitText('你好')).toEqual(['你好'])
    expect(splitText('字'.repeat(WECHAT_SEGMENT_CHARS))).toEqual(['字'.repeat(WECHAT_SEGMENT_CHARS)])
    expect(splitText('   \n')).toEqual([])
    expect(splitText('')).toEqual([])
  })

  it('超长时优先在后半段的最后一个换行处切,没有换行就在句末标点处切,都没有就硬切;每段不超过上限、拼起来是原文', () => {
    const byLine = `${'甲'.repeat(1500)}\n${'乙'.repeat(1000)}`
    expect(splitText(byLine)).toEqual([`${'甲'.repeat(1500)}\n`, '乙'.repeat(1000)])
    const bySentence = `${'丙'.repeat(1200)}。${'丁'.repeat(1200)}`
    expect(splitText(bySentence)).toEqual([`${'丙'.repeat(1200)}。`, '丁'.repeat(1200)])
    const early = `${'戊'.repeat(10)}\n${'己'.repeat(2500)}`
    const hard = splitText(early)
    expect(hard.map((segment) => Array.from(segment).length)).toEqual([2000, 511])
    for (const text of [byLine, bySentence, early]) expect(splitText(text).join('')).toBe(text)
  })

  it('按字符(码点)数,不把表情这类代理对劈成两半', () => {
    const emoji = '😀'.repeat(2001)
    const segments = splitText(emoji)
    expect(segments.map((segment) => Array.from(segment).length)).toEqual([2000, 1])
    expect(segments.every((segment) => !/[\uD800-\uDBFF]$/.test(segment))).toBe(true)
  })
})
