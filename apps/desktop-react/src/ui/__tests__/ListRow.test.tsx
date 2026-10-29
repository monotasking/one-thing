import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ListRow, ListRowGroup } from '../ListRow'

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const css = strip(readFileSync(path.join(__dirname, '../ListRow.module.css'), 'utf-8'))
const tokens = strip(readFileSync(path.join(__dirname, '../../styles/tokens.css'), 'utf-8'))
const block = (selector: string) => css.slice(css.indexOf(selector)).split('}')[0]
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim()

describe('ListRow 生命状态', () => {
  it('挂载画一行,卸载零残留', () => {
    const { container, unmount } = render(<ListRow title="门回显" />)
    expect(container.childElementCount).toBe(1)
    unmount()
    expect(container.innerHTML).toBe('')
  })

  it('空槽不画节点:只给标题时没有图标位、说明、读数、动作、底行', () => {
    const { container } = render(<ListRow title="门回显" />)
    for (const part of ['media', 'description', 'meta', 'actions', 'foot']) {
      expect(container.querySelector(`[class*="${part}"]`), part).toBeNull()
    }
  })

  it('五个槽都给时各在各位', () => {
    render(
      <ListRow
        media={<span data-testid="dot" />}
        title="门回显"
        description="Local command"
        meta="14:02"
        actions={<button type="button">Edit</button>}
      >
        <span>Ask me before each call</span>
      </ListRow>,
    )
    expect(screen.getByTestId('dot')).toBeTruthy()
    expect(screen.getByText('Local command').className).toMatch(/description/)
    expect(screen.getByText('14:02').className).toMatch(/meta/)
    expect(screen.getByRole('button', { name: 'Edit' }).parentElement?.className).toMatch(/actions/)
    expect(screen.getByText('Ask me before each call').parentElement?.className).toMatch(/foot/)
  })
})

describe('ListRow 在组里与组外', () => {
  it('独立的一行不报角色;放进组里是 listitem,组是带名字的 list', () => {
    const { container } = render(<ListRow title="单独一行" />)
    expect(container.firstElementChild?.getAttribute('role')).toBeNull()
    render(
      <ListRowGroup label="连接器">
        <ListRow title="门回显" />
        <ListRow title="网关" />
      </ListRowGroup>,
    )
    const list = screen.getByRole('list', { name: '连接器' })
    expect(list.querySelectorAll('[role="listitem"]')).toHaveLength(2)
  })

  it('组定尺寸,行自己写的尺寸赢', () => {
    render(
      <ListRowGroup size="md" label="组">
        <ListRow title="跟组" />
        <ListRow title="自定" size="sm" />
      </ListRowGroup>,
    )
    const items = screen.getAllByRole('listitem')
    expect(items.map((it) => it.getAttribute('data-size'))).toEqual(['md', 'sm'])
  })
})

describe('ListRow 交互状态', () => {
  it('静态行没有按钮,也没有悬停底色', () => {
    const { container } = render(<ListRow title="门回显" />)
    expect(container.querySelector('button')).toBeNull()
    expect(css).not.toMatch(/\.row:hover/)
  })

  it('可按的行是一颗按钮:点一下调 onClick,展开态报 aria-expanded', () => {
    const onClick = vi.fn()
    render(<ListRow title="模型下载完成" onClick={onClick} expanded={false} />)
    const button = screen.getByRole('button', { name: /模型下载完成/ })
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('可按的行悬停出 --st-hover 的底,随 --dur 过渡', () => {
    expect(block('.pressable:hover:not(:disabled) {')).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block('.pressable {')).toMatch(/transition:\s*background var\(--dur\) var\(--ease\)/)
  })
})

describe('ListRow 超量与几何', () => {
  it('标题一行省略、说明两行截断,动作与读数不让位', () => {
    expect(block('.title {')).toMatch(/white-space:\s*nowrap/)
    expect(block('.title {')).toMatch(/text-overflow:\s*ellipsis/)
    expect(block('.description {')).toMatch(/-webkit-line-clamp:\s*2/)
    expect(block('.actions {')).toMatch(/flex:\s*none/)
    expect(block('.meta {')).toMatch(/flex:\s*none/)
    expect(block('.text {')).toMatch(/min-width:\s*0/)
  })

  it('组里一行都没有时不占地方', () => {
    expect(block('.group:empty {')).toMatch(/display:\s*none/)
  })

  it('分隔线那一型不裁内容:焦点环是 outline,裁掉就看不见了,圆角改由首尾两行自己带', () => {
    expect(block(".group[data-look='divided'] {")).not.toMatch(/overflow/)
    expect(block(".group[data-look='divided'] > .item:first-child {")).toMatch(/border-top-left-radius/)
    expect(block('.row {')).toMatch(/border-radius:\s*inherit/)
  })

  it('有说明时图标位贴着标题那一行,底行与文字列对齐', () => {
    expect(block('.row:has(.description) > .media {')).toMatch(/align-self:\s*flex-start/)
    expect(block('.media {')).toMatch(/min-height:\s*calc\(var\(--row-title-fs\) \* var\(--row-title-lh\)\)/)
    expect(block('.item:has(> .row > .media) > .foot {')).toMatch(
      /padding-left:\s*calc\(var\(--row-px\) \+ var\(--row-media-w\) \+ var\(--row-gap\)\)/,
    )
  })

  it('vega 的数:小号 12 / 10 / 10,中号 16 / 14 / 14,标题 14 中等粗细', () => {
    expect([token('row-px-sm'), token('row-py-sm'), token('row-gap-sm')]).toEqual(['var(--sp-3)', '10px', '10px'])
    expect([token('row-px-md'), token('row-py-md'), token('row-gap-md')]).toEqual(['var(--sp-4)', '14px', '14px'])
    expect([token('row-title-fs'), token('row-title-fw')]).toEqual(['var(--ctl-fs)', 'var(--ctl-fw)'])
  })
})
