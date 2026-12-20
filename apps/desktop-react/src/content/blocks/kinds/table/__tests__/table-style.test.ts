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

describe('表格撑满栏宽,不横向滚动', () => {
  const table = block('.table')

  it('宽度就是栏宽', () => {
    expect(table).toContain('width: 100%')
    expect(table).not.toContain('max-content')
  })

  it('格子里的字折行,长串也能断开', () => {
    const cells = block('.th,\n.td')
    expect(cells).not.toContain('nowrap')
    expect(cells).toContain('overflow-wrap: anywhere')
  })

  it('第一列不再粘住', () => {
    expect(rules).not.toContain('position: sticky')
  })
})

describe('没有行列 hover 底色', () => {
  it('悬停规则里一条底色都不涂,只管复制图标的显隐', () => {
    expect(rules).not.toContain('--cell-tint')
    const hoverRules = [...rules.matchAll(/[^{}]*:hover[^{}]*\{([^}]*)\}/g)].map((m) => m[1])
    expect(hoverRules.length).toBeGreaterThan(0)
    for (const decl of hoverRules) {
      expect(decl).not.toMatch(/background/)
    }
  })
})
