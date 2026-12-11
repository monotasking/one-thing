import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'


const cssPath = path.resolve(__dirname, '../Table.module.css')
const css = readFileSync(cssPath, 'utf-8')

const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(rules)?.[1] ?? ''
}

describe('表格不收缩', () => {
  const table = block('.table')

  it('列宽由内容决定,不是把容器宽度均分给每一列', () => {
    expect(table).toContain('width: max-content')
    expect(table).toContain('min-width: 100%')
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
    const hoverRules = [...rules.matchAll(/[^{}]*:hover[^{}]*\{([^}]*)\}/g)].map((m) => m[1])
    for (const decl of hoverRules) {
      expect(decl).not.toMatch(/(?:^|[;{\s])background\s*:/)
      expect(decl).not.toMatch(/(?:^|[;{\s])background-color\s*:/)
    }
  })
})
