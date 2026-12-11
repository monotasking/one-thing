import { describe, expect, it } from 'vitest'
import { DIRECTORY_GLYPH, LINK_MAIL_GLYPH, LINK_UNKNOWN_GLYPH, LINK_WEB_GLYPH, glyphOf } from '../data/file-icons'
import { isHtmlFile, linkActions, linkGlyphOf, localFileOf } from './link-open'

describe('正文链接前面的图标', () => {
  it('本机文件按文件名走文件那套判据 —— .ts 是 TS 字标,不是一张通用纸', () => {
    expect(linkGlyphOf('/Users/me/a.ts')).toEqual(glyphOf('a.ts', 'file'))
    expect(linkGlyphOf('file:///Users/me/a%20b.py')).toEqual(glyphOf('a b.py', 'file'))
    expect(linkGlyphOf('~/notes/today.md')).toEqual(glyphOf('today.md', 'file'))
  })

  it('尾斜杠 = 目录;网页 / mailto / 打不开的 scheme 各有自己的槽位', () => {
    expect(linkGlyphOf('/Users/me/notes/')).toEqual(DIRECTORY_GLYPH)
    expect(linkGlyphOf('https://e.com/a')).toEqual(LINK_WEB_GLYPH)
    expect(linkGlyphOf('mailto:a@b.test')).toEqual(LINK_MAIL_GLYPH)
    expect(linkGlyphOf('javascript:alert(1)')).toEqual(LINK_UNKNOWN_GLYPH)
  })

  it('路径里的 query / hash 不参与扩展名判断', () => {
    expect(linkGlyphOf('/Users/me/a.ts?raw=1')).toEqual(glyphOf('a.ts', 'file'))
    expect(linkGlyphOf('/Users/me/a.md#L10')).toEqual(glyphOf('a.md', 'file'))
  })
})

describe('相对地址', () => {
  it('给了工作目录:拼成绝对路径,query / hash 不参与拼', () => {
    expect(localFileOf('scratchpad/table-code-sample.html', '/Users/me/proj')).toBe(
      '/Users/me/proj/scratchpad/table-code-sample.html',
    )
    expect(localFileOf('scratchpad/a.md#L12', '/Users/me/proj')).toBe('/Users/me/proj/scratchpad/a.md')
    expect(localFileOf('./a/b.ts', '/Users/me/proj')).toBe('/Users/me/proj/a/b.ts')
    expect(localFileOf('../notes/b.md', '/Users/me/proj/src')).toBe('/Users/me/proj/notes/b.md')
  })

  it('尾斜杠是作者说「这是个目录」的那一个字,拼完不被吃掉', () => {
    expect(localFileOf('notes/', '/Users/me/proj')).toBe('/Users/me/proj/notes/')
    expect(linkGlyphOf('notes/', '/Users/me/proj')).toEqual(DIRECTORY_GLYPH)
  })

  it('图标按拼出来的名字走文件那套判据', () => {
    expect(linkGlyphOf('scratchpad/table-code-sample.html', '/Users/me/proj')).toEqual(
      glyphOf('table-code-sample.html', 'file'),
    )
  })

  it('没有基准:相对地址仍不是本机路径(不猜工作目录)', () => {
    expect(localFileOf('scratchpad/a.html')).toBeNull()
    expect(linkGlyphOf('scratchpad/a.html')).toEqual(LINK_UNKNOWN_GLYPH)
  })

  it('锚点 / 协议相对 / 有 scheme 的地址,有基准也不会被当成文件', () => {
    expect(localFileOf('#intro', '/Users/me/proj')).toBeNull()
    expect(localFileOf('//e.com/a/b.ts', '/Users/me/proj')).toBeNull()
    expect(localFileOf('javascript:alert(1)', '/Users/me/proj')).toBeNull()
    expect(localFileOf('https://e.com/a/b.ts', '/Users/me/proj')).toBeNull()
  })
})

describe('本机 html 文件', () => {
  it('html / htm 认,大小写不敏感', () => {
    expect(isHtmlFile('/Users/me/a.html')).toBe(true)
    expect(isHtmlFile('/Users/me/a.HTM')).toBe(true)
  })

  it('query / hash 不参与判断', () => {
    expect(isHtmlFile('/Users/me/a.html?raw=1')).toBe(true)
    expect(isHtmlFile('/Users/me/a.html#L10')).toBe(true)
  })

  it('别的扩展名 / 没有扩展名都算不上', () => {
    expect(isHtmlFile('/Users/me/a.md')).toBe(false)
    expect(isHtmlFile('/Users/me/notes/')).toBe(false)
    expect(isHtmlFile('/Users/me/a.htmlx')).toBe(false)
  })
})

describe('链接菜单的动作表', () => {
  const ids = (href: string) => linkActions(href).map((action) => action.id)

  it('http(s):内置 ▷ 默认 ▷ 复制', () => {
    expect(ids('https://e.com/a')).toEqual(['embedded', 'default', 'copy'])
  })

  it('mailto:没有内置浏览器那一行', () => {
    expect(ids('mailto:a@b.test')).toEqual(['default', 'copy'])
  })

  it('开不了的 scheme 只剩复制', () => {
    expect(ids('javascript:alert(1)')).toEqual(['copy'])
  })
})
