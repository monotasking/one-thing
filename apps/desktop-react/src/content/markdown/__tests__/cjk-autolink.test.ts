import { describe, expect, it } from 'vitest'
import { inlineText, type InlineNode } from '../../model/inline'
import { parseMarkdown } from '../parse'

const inlineOf = (text: string): readonly InlineNode[] => {
  const block = parseMarkdown(text)[0]?.block
  return block && 'inline' in block ? block.inline : []
}

const linksOf = (text: string): { href: string; text: string }[] =>
  inlineOf(text).flatMap((node) => (node.type === 'link' ? [{ href: node.href, text: inlineText(node.children) }] : []))

const hrefsOf = (text: string): string[] => linksOf(text).map((link) => link.href)

describe('裸网址后面紧跟中文标点', () => {
  it('全角括号里的网址:右括号与后面整句都不进链接,原文一字不少', () => {
    const source = '云端选项（https://agent-reach.ai/），是否使用由你决定。'
    expect(linksOf(source)).toEqual([{ href: 'https://agent-reach.ai/', text: 'https://agent-reach.ai/' }])
    expect(inlineText(inlineOf(source))).toBe(source)
  })

  it('各式中文标点都收尾,域名后与路径后一样', () => {
    for (const mark of ['，', '。', '、', '；', '：', '？', '！', '）', '」', '』', '》', '】', '”', '’', '…', '—']) {
      expect(hrefsOf(`见 https://a.com${mark}然后`), mark).toEqual(['https://a.com'])
      expect(hrefsOf(`见 https://a.com/x?y=1#z${mark}然后`), mark).toEqual(['https://a.com/x?y=1#z'])
    }
  })

  it('www 开头的同样收尾,紧跟在中文标点后面也认', () => {
    expect(hrefsOf('见 www.a.com/x，好')).toEqual(['http://www.a.com/x'])
    expect(hrefsOf('（www.a.com），好')).toEqual(['http://www.a.com'])
  })

  it('收尾之后的行内记号与下一个网址照常解析', () => {
    const nodes = inlineOf('https://a.com，**重点**、https://b.com。')
    expect(nodes.map((node) => node.type)).toEqual(['link', 'text', 'emphasis', 'text', 'link', 'text'])
  })

  it('标点前的半角收尾规则不变', () => {
    expect(hrefsOf('(https://a.com/x) 好')).toEqual(['https://a.com/x'])
    expect(hrefsOf('见 https://a.com/x.，好')).toEqual(['https://a.com/x'])
    expect(hrefsOf('https://a.com/f(x)，好')).toEqual(['https://a.com/f(x)'])
  })

  it('网址里的汉字与写明的链接地址不动', () => {
    expect(hrefsOf('https://zh.wikipedia.org/wiki/中文 好')).toEqual(['https://zh.wikipedia.org/wiki/中文'])
    expect(linksOf('[文，档](https://a.com/x，y)')).toEqual([{ href: 'https://a.com/x，y', text: '文，档' }])
  })
})
