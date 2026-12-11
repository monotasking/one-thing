import { describe, expect, it } from 'vitest'
import { isImageEmbedTarget, splitWikiEmbeds } from '../wiki-embed'


const join = (pieces: ReturnType<typeof splitWikiEmbeds>): string =>
  pieces.map((piece) => (piece.type === 'text' ? piece.text : `![[${piece.target}${piece.tail ? `|${piece.tail}` : ''}]]`)).join('')

describe('splitWikiEmbeds', () => {
  it('独占一条:切成一枚嵌入', () => {
    expect(splitWikiEmbeds('![[shot.png]]')).toEqual([{ type: 'embed', target: 'shot.png' }])
  })

  it('夹在字里:前后各一段文字', () => {
    expect(splitWikiEmbeds('看图 ![[a/b.png]] 结束')).toEqual([
      { type: 'text', text: '看图 ' },
      { type: 'embed', target: 'a/b.png' },
      { type: 'text', text: ' 结束' },
    ])
  })

  it('尾段(`|300` / `|别名`)原样留在 tail 上', () => {
    expect(splitWikiEmbeds('![[shot.png|300]]')).toEqual([{ type: 'embed', target: 'shot.png', tail: '300' }])
    expect(splitWikiEmbeds('![[shot.png|一张图]]')).toEqual([{ type: 'embed', target: 'shot.png', tail: '一张图' }])
  })

  it('`#heading` 不进目标(那是「嵌入某一段」,与图无关)', () => {
    expect(splitWikiEmbeds('![[shot.png#x]]')).toEqual([{ type: 'embed', target: 'shot.png' }])
  })

  it('嵌一篇笔记 / 空名字 / 非图片扩展名 —— 一个字都不吞', () => {
    for (const text of ['![[某篇笔记]]', '![[ ]]', '![[notes.md]]', '![[a.pdf]]']) {
      expect(splitWikiEmbeds(text)).toEqual([{ type: 'text', text }])
    }
  })

  it('拼回去逐字等于输入', () => {
    const text = '前 ![[a.png]] 中 ![[b.png|200]] 后 ![[笔记]]'
    expect(join(splitWikiEmbeds(text))).toBe(text)
  })

  it('isImageEmbedTarget 只认图片扩展名', () => {
    expect(isImageEmbedTarget('a.PNG')).toBe(true)
    expect(isImageEmbedTarget('dir/a.svg')).toBe(true)
    expect(isImageEmbedTarget('a.md')).toBe(false)
  })
})
