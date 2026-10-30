import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (file: string) => `\n${readFileSync(path.join(__dirname, file), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const block = (css: string, selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]
const card = read('../Card.module.css')
const field = read('../Field.module.css')
const tokens = read('../../styles/tokens.css')

describe('Card 照 vega', () => {
  it('sm 档内边距与块间距 16、md 档 24;圆角 14;有边线时一层浅影', () => {
    expect(block(card, '.card {')).toMatch(/--card-spacing:\s*var\(--sp-4\)/)
    expect(block(card, '.card {')).toMatch(/padding:\s*var\(--card-spacing\)/)
    expect(block(card, '.card {')).toMatch(/gap:\s*var\(--card-spacing\)/)
    expect(block(card, ".card[data-size='md'] {")).toMatch(/--card-spacing:\s*var\(--sp-5\)/)
    expect(block(card, '.card {')).toMatch(/border-radius:\s*var\(--r-3\)/)
    expect(block(card, '.bordered {')).toMatch(/box-shadow:\s*var\(--elev-ctl\)/)
  })

  it('头部是网格:间距 4;有动作时右侧一栏、动作跨两行;标题 14(md 16)中等、说明 14 浅色', () => {
    expect(block(card, '.head {')).toMatch(/gap:\s*var\(--sp-1\)/)
    expect(block(card, '.head[data-actions] {')).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\) auto/)
    expect(block(card, '.actions {')).toMatch(/grid-row:\s*1 \/ span 2/)
    expect(block(card, '.title {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect(block(card, ".card[data-size='md'] .title {")).toMatch(/font-size:\s*var\(--card-title-fs\)/)
    expect(tokens).toMatch(/--card-title-fs:\s*16px/)
    expect(block(card, '.noteBelow {')).toMatch(/color:\s*var\(--text-3\)/)
  })
})

describe('Field 照 vega', () => {
  it('md 档上下 12、标签 14 号中等、说明与错误 14 号;sm 档 8 / 12 号', () => {
    expect(block(field, '.stack {')).toMatch(/gap:\s*var\(--field-stack-gap\)/)
    expect(block(field, '.md {')).toMatch(/--field-stack-gap:\s*var\(--sp-3\)/)
    expect(block(field, '.md {')).toMatch(/--field-label-fs:\s*var\(--ctl-fs\)/)
    expect(block(field, '.md {')).toMatch(/--field-note-fs:\s*var\(--ctl-fs\)/)
    expect(block(field, '.sm {')).toMatch(/--field-stack-gap:\s*var\(--sp-2\)/)
    expect(block(field, '.label {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect(block(field, '.hint {')).toMatch(/color:\s*var\(--text-3\)/)
  })

  it('输入框内部间距仍读 --field-gap,与 Field 的版式间距两不相干', () => {
    expect(block(field, '.md {')).toMatch(/--field-gap:\s*var\(--sp-2\)/)
    expect(block(field, '.inline {')).not.toMatch(/--field-gap\)/)
  })
})
