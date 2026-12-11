import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BlockView } from '../../../BlockView'
import type { BlockCtx } from '../../../registry'
import type { BlockModel } from '../../../../model/blocks'


const cssPath = path.resolve(__dirname, '../Quote.module.css')
const css = readFileSync(cssPath, 'utf-8')
const tokensCss = readFileSync(
  path.resolve(__dirname, '../../../../../styles/tokens.css'),
  'utf-8',
)

const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')

const topLevelBlock = /(?:^|\n)\.quote\s*\{([^}]*)\}/.exec(rules)?.[1] ?? ''

function token(name: string): string | undefined {
  return new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(tokensCss)?.[1]?.trim()
}

describe('引用块定稿 C · 大引号纯排版', () => {
  it('① 大引号在场:伪元素 + U+201C + line-2 色', () => {
    expect(rules).toMatch(/\.quote::before\s*\{/)
    expect(rules).toContain("content: '\\201C'")
    expect(rules).toMatch(/\.quote::before[\s\S]*?color:\s*var\(--line-2\)/)
    expect(rules).toMatch(/\.quote::before[\s\S]*?position:\s*absolute/)
  })

  it('② 零盒零线:不描边、不涂底(左竖线禁令在这里最容易破)', () => {
    expect(rules).not.toMatch(/border-inline-start/)
    expect(rules).not.toMatch(/border-left/)
    expect(rules).not.toMatch(/(^|[;{\s])border\s*:/)
    expect(rules).not.toMatch(/(^|[;{\s])background/)
  })

  it('③ UA 的 margin-inline 已清 —— 缩进只有一个产地', () => {
    expect(rules).toMatch(/margin-inline:\s*0/)
    expect(rules).toMatch(/padding-inline-start:\s*var\(--quote-pad\)/)
    expect(topLevelBlock).not.toMatch(/margin-block/)
  })

  it('④ 嵌套小一号:引号 20 / 缩进 22,与顶层的 26 / 26 不是同一组数', () => {
    expect(rules).toMatch(/\.quote\s+\.quote[\s\S]*?padding-inline-start:\s*var\(--quote-pad-nested\)/)
    expect(rules).toMatch(/\.quote\s+\.quote::before[\s\S]*?font-size:\s*var\(--quote-mark-nested\)/)
    expect(rules).toMatch(/\.quote\s+\.quote\s*\{[^}]*margin-block:\s*0/)
    expect(token('--quote-pad')).toBe('26px')
    expect(token('--quote-mark')).toBe('26px')
    expect(token('--quote-pad-nested')).toBe('22px')
    expect(token('--quote-mark-nested')).toBe('20px')
  })

  it('⑤ 组件里零字面几何 —— px 只许出现在 tokens.css(铁律)', () => {
    expect(rules).not.toMatch(/\d+px/)
  })

  it('嵌套引用递归成嵌套的 <blockquote>(注册表复用,不是特例)', () => {
    const ctx: BlockCtx = { messageId: 'a1', streaming: false }
    const block: BlockModel = {
      kind: 'quote',
      blocks: [
        { kind: 'paragraph', inline: [{ type: 'text', text: '外层' }] },
        { kind: 'quote', blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: '内层' }] }] },
      ],
    }
    const { container } = render(<BlockView block={block} ctx={ctx} />)
    const outer = container.querySelector('blockquote')
    expect(outer).toBeTruthy()
    expect(outer?.querySelector('blockquote')?.textContent).toContain('内层')
  })
})
