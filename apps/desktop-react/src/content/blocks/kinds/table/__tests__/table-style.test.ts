import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 表格的两条版式政策(2026-11-25),读 **CSS 文本** 守:
 *  ① **不收缩** —— 列宽只由内容决定(`max-content`),容器窄时溢出到壳的横滚,
 *     而不是把某一列压窄;`min-width: 100%` 保住「容器够宽时铺满」。
 *  ② **首列冷冻** —— 横滚时最左那一格粘在左缘(row 底边随单元格走,所以表必须
 *     从 collapse 改成 separate + spacing 0)。
 *
 * 为什么读文本而不是量 DOM:jsdom 不跑 CSS Modules 的样式表,`position: sticky`
 * 与 `width: max-content` 在那一层量不出来(与 quote / prose-rhythm 同一判例)。
 * 「横滚时真的粘住了」是真机的活。
 */

const cssPath = path.resolve(__dirname, '../Table.module.css')
const css = readFileSync(cssPath, 'utf-8')

/** 掏掉注释再断言 —— 政策的名字正大光明写在文件头注里,不该被当成违例。 */
const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 取某条规则(选择器逐字匹配)的声明块。 */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(rules)?.[1] ?? ''
}

describe('表格不收缩', () => {
  const table = block('.table')

  it('列宽由内容决定,不是把容器宽度均分给每一列', () => {
    expect(table).toContain('width: max-content')
    // 容器更宽时仍然铺满,避免窄表右边空出一截。
    expect(table).toContain('min-width: 100%')
    // 回退成 width: 100% 就是「收缩」那一档,直接红。
    expect(table).not.toMatch(/(?:^|[^-])width:\s*100%/)
  })

  it('单元格不折行(不收缩的另一半:一行字不断)', () => {
    expect(block('.th,\n.td')).toContain('white-space: nowrap')
  })
})

describe('首列冷冻', () => {
  const first = block('.th:first-child,\n.td:first-child')

  it('最左一格粘在滚动口左缘', () => {
    expect(first).toContain('position: sticky')
    expect(first).toContain('left: 0')
  })

  it('粘住的格子自带不透明底,横滚的正文不会从它底下穿过去', () => {
    expect(first).toContain('background-color: var(--surface-2)')
  })

  it('表从 collapse 改成 separate:否则粘住的列会把边框留在原地', () => {
    expect(block('.table')).toContain('border-collapse: separate')
    expect(block('.table')).toContain('border-spacing: 0')
  })
})

describe('一格底色只有一个产地', () => {
  it('行 hover 与列感应都只写 --cell-tint,不再直接涂 background', () => {
    expect(block('.row:hover .td')).toContain('--cell-tint: var(--st-hover)')
    // 首列那两层读的就是这一格,漏一处就会在横滚时断色。
    const hoverRules = [...rules.matchAll(/[^{}]*:hover[^{}]*\{([^}]*)\}/g)].map((m) => m[1])
    for (const decl of hoverRules) {
      expect(decl).not.toMatch(/(?:^|[;{\s])background\s*:/)
      expect(decl).not.toMatch(/(?:^|[;{\s])background-color\s*:/)
    }
  })
})
