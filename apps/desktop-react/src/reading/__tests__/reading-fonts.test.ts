import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BODY_FONT_FAMILIES, CJK_FONT_FAMILIES, MONO_FONT_FAMILIES, bodyFontPreview, cjkFontPreview, monoFontPreview } from '../fonts'
import { READING_BODY_FONTS, READING_CJK_FONTS, READING_MONO_FONTS } from '../types'

const tokensCss = readFileSync(path.resolve(__dirname, '../../styles/tokens.css'), 'utf-8')
const fontsCss = readFileSync(path.resolve(__dirname, '../../assets/fonts/fonts.css'), 'utf-8')
const SYSTEM_FAMILIES = new Set(['PingFang SC', 'Songti SC'])

function declaredFiles(family: string) {
  const blocks = fontsCss.split('@font-face').filter((block) => block.includes(`font-family: '${family}';`))
  return blocks.map((block) => /url\('\.\/([^']+)'\)/.exec(block)?.[1])
}

function ruleFor(selector: string) {
  const at = tokensCss.indexOf(`${selector} {`)
  return at < 0 ? '' : tokensCss.slice(at, tokensCss.indexOf('}', at))
}

describe('字体表与 CSS 说的是同一套字体', () => {
  it('每一种正文字体在设置里的名字就是 CSS 里的字体名', () => {
    for (const font of READING_BODY_FONTS) {
      expect(ruleFor(`:root[data-reading-body-font='${font}']`)).toContain(`--pr-font-latin: '${BODY_FONT_FAMILIES[font]}';`)
    }
  })

  it('标题字体选一种正文字体时,CSS 里用的是同一个字体名', () => {
    for (const font of READING_BODY_FONTS) {
      expect(ruleFor(`:root[data-reading-heading-font='${font}']`)).toContain(`--pr-font-heading: '${BODY_FONT_FAMILIES[font]}',`)
    }
  })

  it('中文字体的回退次序与 CSS 一致', () => {
    for (const font of READING_CJK_FONTS) {
      const families = CJK_FONT_FAMILIES[font].map((family) => `'${family}'`).join(', ')
      expect(ruleFor(`:root[data-reading-cjk-font='${font}']`)).toContain(`--pr-font-cjk: ${families};`)
    }
  })

  it('等宽字体与 CSS 一致,系统等宽只剩回退栈', () => {
    for (const font of READING_MONO_FONTS) {
      expect(ruleFor(`:root[data-reading-mono-font='${font}']`)).toContain(`--pr-font-mono: ${monoFontPreview(font)};`)
    }
    expect(MONO_FONT_FAMILIES.system).toBe(null)
  })
})

describe('下拉里的预览字体', () => {
  it('正文字体的预览先用它自己,中文跟着当前的中文字体', () => {
    expect(bodyFontPreview('lora')).toBe("'Lora', var(--pr-font-cjk), var(--pr-font-fallback)")
  })

  it('中文字体的预览按它自己的回退次序', () => {
    expect(cjkFontPreview('songti')).toBe("'Songti SC', 'Noto Sans SC', var(--pr-font-fallback)")
  })
})

describe('能选的字体都随包带着', () => {
  const bundled = [
    ...Object.values(BODY_FONT_FAMILIES),
    ...Object.values(CJK_FONT_FAMILIES).flat().filter((family) => !SYSTEM_FAMILIES.has(family)),
    ...Object.values(MONO_FONT_FAMILIES).filter((family): family is NonNullable<typeof family> => family !== null),
  ]

  it.each([...new Set(bundled)])('%s 在本地字体表里有 @font-face,文件都在', (family) => {
    const files = declaredFiles(family)
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) expect(existsSync(path.resolve(__dirname, '../../assets/fonts', file ?? ''))).toBe(true)
  })

  it('衬线正文字体带斜体,强调不靠浏览器斜拉', () => {
    for (const family of ['Lora', 'Merriweather', 'Noto Serif']) {
      expect(fontsCss).toMatch(new RegExp(`font-family: '${family}';\\s*font-style: italic;`))
    }
  })
})
