import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (relative: string) => readFileSync(path.resolve(__dirname, relative), 'utf-8')
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

const typeset = read('../../styles/typeset.css')
const chat = withoutComments(read('../ChatStream.module.css'))
const tokens = withoutComments(read('../../styles/tokens.css'))
const heading = read('../blocks/kinds/heading/Heading.module.css')

function readingRoot() {
  const at = tokens.indexOf(':root {\n  --pr-fs:')
  const derived = tokens.indexOf(':root,\n[data-reading-preview]')
  return tokens.slice(at, tokens.indexOf('}', derived))
}

function typesetRule(selector: string) {
  const at = typeset.indexOf(`\n    ${selector} {`)
  return at < 0 ? '' : typeset.slice(at, typeset.indexOf('}', at))
}

function cssRule(css: string, selector: string) {
  const at = css.lastIndexOf(`${selector} {`)
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
}

describe('聊天正文的排版引擎是 shadcn 的 typeset.css', () => {
  it('typeset.css 随仓库带着,是 shadcn 原文去掉注释与焦点环,许可证放在旁边', () => {
    expect(typeset).toContain('@layer components')
    expect(typeset).toContain('.typeset')
    expect(typeset).not.toContain('/*')
    expect(typeset).not.toMatch(/:focus|outline/)
    const license = path.resolve(__dirname, '../../styles/typeset.LICENSE.md')
    expect(existsSync(license)).toBe(true)
    expect(readFileSync(license, 'utf-8')).toContain('MIT License')
  })

  it('排版规则用 @scope 限在 typeset 之内、组件之外,不用每条规则都要逐个祖先去查的通配前缀', () => {
    expect(typeset).toContain('@scope (.typeset) to ([data-slot], .not-typeset, [data-not-typeset]) {')
    expect(typeset).not.toContain('*:not(')
    expect(typeset).not.toContain(':where(')
    expect(typesetRule('p')).toContain('margin-block-start: var(--typeset-flow)')
  })

  it('入口在全局样式之后引入 typeset.css', () => {
    const main = read('../../main.tsx')
    expect(main.indexOf("import './styles/typeset.css'")).toBeGreaterThan(main.indexOf("import './styles/global.css'"))
  })

  it('消息框把阅读设置接到 typeset 的六个变量上', () => {
    for (const pair of [
      '--typeset-size: var(--pr-fs)',
      '--typeset-leading: var(--pr-lh)',
      '--typeset-flow: var(--pr-flow)',
      '--typeset-font-body: var(--pr-font-body)',
      '--typeset-font-heading: var(--pr-font-heading)',
      '--typeset-font-mono: var(--pr-font-mono)',
    ]) {
      expect(chat).toContain(pair)
    }
  })

  it('消息框自己不再排段与段的间距,也不再清浏览器的块边距', () => {
    expect(chat).not.toContain('.row > * + *')
    expect(chat).not.toMatch(/\.row > \*\s*\{/)
    expect(chat).not.toContain('data-prose')
  })

  it('消息里的组件保持界面的字体、字号与行高,块与块之间是取整后的段距', () => {
    expect(chat).toMatch(/\.row > \[data-slot\]:not\(\[data-slot='quote'\], \[data-slot='math'\], \[data-slot='thought'\]\) \{[^}]*font-size: var\(--fs-body\);[^}]*line-height: var\(--lh-ui\);/)
    expect(cssRule(chat, '.row > :where(:not(:first-child))')).toContain('margin-block-start: var(--chat-flow)')
    expect(cssRule(chat, '.rhythm')).toContain('--chat-flow: round(calc(1.4 * var(--pr-flow-k) * var(--pr-fs)), 1px)')
    expect(cssRule(chat, '.row > :where([data-slot])')).toContain('margin-block-end: 0')
  })

  it('正文块裁掉首末半个行距,间距量的就是看得见的距离', () => {
    expect(cssRule(chat, '.row > :where(p, ul, ol, blockquote, h1, h2, h3, h4, h5, h6)')).toContain('text-box: trim-both text')
  })

  it('标题贴着下面那块,段落后的列表与界面块更近,工具组单独收紧', () => {
    expect(cssRule(chat, ".row > :is(h1, h2, h3, h4, h5, h6) + :where(:not([data-slot='chrome']))")).toContain('var(--chat-heading-gap)')
    expect(cssRule(chat, '.row > p + :is(ul, ol)')).toContain('var(--chat-lead)')
    expect(cssRule(chat, ".row > [data-slot='tool'] + [data-slot='tool']")).toContain('var(--chat-tool-pair)')
    expect(cssRule(chat, ".row > [data-slot='chrome']")).toContain('margin-block-start: var(--sp-1-5)')
  })

  it('中英文之间自动留空,段落最后一行不留孤字', () => {
    expect(chat).toContain('text-autospace: normal')
    expect(chat).toContain('text-wrap: pretty')
  })

  it('用户那条气泡裁掉首行之上与末行之下多出来的行距', () => {
    expect(cssRule(chat, '.user')).toContain('text-box: trim-both text')
  })
})

describe('不走 typeset 的地方用同一套公式', () => {
  it('编辑视图读的间距变量与 typeset 的公式一致', () => {
    const root = readingRoot()
    expect(typesetRule('h2')).toContain('margin-block-start: calc(var(--typeset-flow) * 1.4)')
    expect(root).toContain('--pr-h2-top: calc(var(--pr-flow) * 1.4)')
    expect(typesetRule('h3')).toContain('margin-block-start: var(--typeset-flow)')
    expect(root).toContain('--pr-h3-top: var(--pr-flow)')
    expect(typesetRule('h1 + *, h2 + *, h3 + *, h4 + *, h5 + *, h6 + *')).toContain('margin-block-start: var(--typeset-heading-gap)')
    expect(typeset).toContain('--typeset-heading-gap: 1em;')
    expect(root).toContain('--pr-heading-gap: calc(var(--pr-heading-gap-k) * 1em)')
    expect(root).toContain('--pr-heading-gap-k: 1;')
    expect(root).toContain('--pr-h2-btm: var(--pr-heading-gap)')
    expect(root).toContain('--pr-h3-btm: var(--pr-heading-gap)')
    expect(typesetRule('li')).toContain('margin-block-start: 0.5em')
    expect(root).toContain('--pr-li: 0.5em')
    expect(root).toContain('--pr-gap: var(--pr-flow)')
  })

  it('标题的字号与行高和 typeset 相同,聊天与编辑视图长得一样', () => {
    for (const level of ['h1', 'h2', 'h3']) {
      const ours = cssRule(heading, `.${level}`)
      const theirs = typesetRule(level)
      const size = /font-size: ([^;]+);/.exec(theirs)?.[1]
      const leading = /line-height: ([^;]+);/.exec(theirs)?.[1]
      expect(ours).toContain(`font-size: ${size};`)
      expect(ours).toContain(`line-height: ${leading};`)
    }
  })
})
