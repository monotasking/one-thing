import { beforeEach, describe, expect, it } from 'vitest'
import { __resetWordTokenCacheForTests, tokenizeWords } from '../word-tokens'

/**
 * 分词只回答三件事:切在哪、每一格带哪个起点、拼回去还是不是原文。
 * `start` 同时是 React 的 key,所以「起点稳定」与「逐字拼回」一样是契约。
 */

const joined = (text: string) => tokenizeWords(text).map((t) => t.text).join('')

beforeEach(() => {
  __resetWordTokenCacheForTests()
})

describe('ASCII:字母数字串是一格,标点空格并到前一格', () => {
  it('两个词按空格切开,空格跟在第一个词后面', () => {
    expect(tokenizeWords('Hello, world!')).toEqual([
      { start: 0, text: 'Hello, ' },
      { start: 7, text: 'world!' },
    ])
  })

  it('开头的标点自成第一格(它前面没有词可以并)', () => {
    expect(tokenizeWords('-- foo')).toEqual([
      { start: 0, text: '-- ' },
      { start: 3, text: 'foo' },
    ])
  })

  it('连续标点 / 空白跟着前一个词走', () => {
    expect(tokenizeWords('a  ,  b')).toEqual([
      { start: 0, text: 'a  ,  ' },
      { start: 6, text: 'b' },
    ])
  })

  it('起点是 UTF-16 下标,逐格相接', () => {
    const tokens = tokenizeWords('one two three')
    expect(tokens.map((t) => t.start)).toEqual([0, 4, 8])
    expect(joined('one two three')).toBe('one two three')
  })
})

describe('非 ASCII:按词切,不是按字', () => {
  it('中文的词比字少(Segmenter 的 word 粒度),拼回去仍是原文', () => {
    const tokens = tokenizeWords('你好世界，继续写。')
    expect(joined('你好世界，继续写。')).toBe('你好世界，继续写。')
    // 断言的判据是「不是每个字符一格」,具体切分交给 ICU。
    expect(tokens.length).toBeLessThan('你好世界，继续写。'.length)
  })

  it('每一格的起点都与它在前一格之后的偏移吻合', () => {
    const text = '中文 mixed 内容，ok'
    let expected = 0
    for (const token of tokenizeWords(text)) {
      expect(token.start).toBe(expected)
      expected += token.text.length
    }
    expect(expected).toBe(text.length)
  })

  it('开头是标点时同样自成第一格', () => {
    const tokens = tokenizeWords('「引用」一句')
    expect(tokens[0]!.start).toBe(0)
    expect(joined('「引用」一句')).toBe('「引用」一句')
  })
})

describe('缓存与空串', () => {
  it('同一份文本第二次问拿到同一个实例(toBe)', () => {
    const first = tokenizeWords('cache me')
    expect(tokenizeWords('cache me')).toBe(first)
  })

  it('空串没有任何一格', () => {
    expect(tokenizeWords('')).toEqual([])
  })
})
