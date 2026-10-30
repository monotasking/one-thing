import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemHeader,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from '../Item'

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const css = strip(readFileSync(path.join(__dirname, '../Item.module.css'), 'utf-8'))
const tokens = strip(readFileSync(path.join(__dirname, '../../styles/tokens.css'), 'utf-8'))
const block = (selector: string) => css.slice(css.indexOf(selector)).split('}')[0]
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim()
const resolve = (name: string): string | undefined => {
  const value = token(name)
  const ref = value && /^var\(--([\w-]+)\)$/.exec(value)
  return ref ? resolve(ref[1]) : value
}

describe('Item 生命状态', () => {
  it('挂载画一行,卸载零残留', () => {
    const { container, unmount } = render(
      <Item>
        <ItemContent>
          <ItemTitle>Title Only</ItemTitle>
        </ItemContent>
      </Item>,
    )
    expect(container.childElementCount).toBe(1)
    unmount()
    expect(container.innerHTML).toBe('')
  })

  it('缺省是 vega 的 default 变体、default 尺寸', () => {
    const { container } = render(
      <Item>
        <ItemContent>
          <ItemTitle>Title Only</ItemTitle>
        </ItemContent>
      </Item>,
    )
    const item = container.firstElementChild
    expect(item?.getAttribute('data-variant')).toBe('default')
    expect(item?.getAttribute('data-size')).toBe('md')
  })

  it('十个部件各在各位', () => {
    render(
      <ItemGroup aria-label="组">
        <Item variant="outline" size="sm">
          <ItemHeader>Design System</ItemHeader>
          <ItemMedia variant="icon">
            <svg data-testid="icon" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Inbox</ItemTitle>
            <ItemDescription>View all incoming messages.</ItemDescription>
          </ItemContent>
          <ItemActions>
            <button type="button">Action</button>
          </ItemActions>
          <ItemFooter>12 comments</ItemFooter>
        </Item>
        <ItemSeparator />
      </ItemGroup>,
    )
    expect(screen.getByText('Design System').className).toMatch(/header/)
    expect(screen.getByTestId('icon').parentElement?.getAttribute('data-variant')).toBe('icon')
    expect(screen.getByText('Inbox').className).toMatch(/title/)
    expect(screen.getByText('View all incoming messages.').className).toMatch(/description/)
    expect(screen.getByRole('button', { name: 'Action' }).parentElement?.className).toMatch(/actions/)
    expect(screen.getByText('12 comments').className).toMatch(/footer/)
    expect(screen.getByRole('list', { name: '组' }).lastElementChild?.getAttribute('aria-hidden')).toBe('true')
  })
})

describe('Item 在组里与组外', () => {
  it('独立的一行不报角色;放进组里是 listitem,组是 list;分隔线对读屏不可见', () => {
    const { container } = render(
      <Item>
        <ItemContent>
          <ItemTitle>单独一行</ItemTitle>
        </ItemContent>
      </Item>,
    )
    expect(container.firstElementChild?.getAttribute('role')).toBeNull()
    render(
      <ItemGroup aria-label="消息">
        <Item>
          <ItemContent>
            <ItemTitle>Inbox</ItemTitle>
          </ItemContent>
        </Item>
        <ItemSeparator />
        <Item onClick={() => {}} label="Sent">
          <ItemContent>
            <ItemTitle>Sent</ItemTitle>
          </ItemContent>
        </Item>
      </ItemGroup>,
    )
    const list = screen.getByRole('list', { name: '消息' })
    expect([...list.children].map((c) => c.getAttribute('role') ?? c.getAttribute('aria-hidden'))).toEqual([
      'listitem',
      'true',
      'listitem',
    ])
  })
})

describe('Item 交互状态', () => {
  it('静态行不是按钮,也没有悬停底色', () => {
    const { container } = render(
      <Item>
        <ItemContent>
          <ItemTitle>Title Only</ItemTitle>
        </ItemContent>
      </Item>,
    )
    expect(container.querySelector('button')).toBeNull()
    expect(css).not.toMatch(/\.item:hover/)
  })

  it('可按的行:整行底下铺一颗带名字的按钮,点一下调 onClick,悬停出 --st-hover 的底', () => {
    const onClick = vi.fn()
    render(
      <Item onClick={onClick} label="打开 Inbox">
        <ItemContent>
          <ItemTitle>Inbox</ItemTitle>
        </ItemContent>
      </Item>,
    )
    fireEvent.click(screen.getByRole('button', { name: '打开 Inbox' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(block('.item[data-pressable]:hover {')).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block('.cover {')).toMatch(/inset:\s*0/)
  })

  it('可按的行里还能放按钮:那颗按钮是兄弟不是孩子,点它不触发整行', () => {
    const onRow = vi.fn()
    const onShare = vi.fn()
    render(
      <Item onClick={onRow} label="With Actions (Link)">
        <ItemContent>
          <ItemTitle>With Actions (Link)</ItemTitle>
        </ItemContent>
        <ItemActions>
          <button type="button" onClick={onShare}>Share</button>
        </ItemActions>
      </Item>,
    )
    const share = screen.getByRole('button', { name: 'Share' })
    expect(share.closest('button')).toBe(share)
    expect(share.parentElement?.closest('button')).toBeNull()
    fireEvent.click(share)
    expect(onShare).toHaveBeenCalledTimes(1)
    expect(onRow).not.toHaveBeenCalled()
    expect(block('.item[data-pressable] > :not(.cover) {')).toMatch(/pointer-events:\s*none/)
    expect(css).toMatch(/\.item\[data-pressable\] :is\([^)]*button[^)]*\):not\(\.cover\) \{\s*pointer-events:\s*auto/)
  })
})

describe('Item 照 vega 的数', () => {
  it('三档尺寸:default 16 / 14 / 14、sm 12 / 10 / 10、xs 10 / 8 / 8', () => {
    for (const [size, want] of [
      ['md', ['16px', '14px', '14px']],
      ['sm', ['12px', '10px', '10px']],
      ['xs', ['10px', '8px', '8px']],
    ] as const) {
      expect(['px', 'py', 'gap'].map((part) => resolve(`item-${part}-${size}`)), size).toEqual(want)
    }
  })

  it('组的间距随里面的尺寸:16、10、8', () => {
    expect(block('.group {')).toMatch(/gap:\s*var\(--item-group-gap-md\)/)
    expect(block(".group:has([data-size='sm']) {")).toMatch(/gap:\s*var\(--item-group-gap-sm\)/)
    expect(block(".group:has([data-size='xs']) {")).toMatch(/gap:\s*var\(--item-group-gap-xs\)/)
  })

  it('三个变体:default 透明边、outline 细边、muted 浅底', () => {
    expect(block('.item {')).toMatch(/border:\s*var\(--bw-1\) solid transparent/)
    expect(block(".item[data-variant='outline'] {")).toMatch(/border-color:\s*var\(--line-1\)/)
    expect(block(".item[data-variant='muted'] {")).toMatch(/background:\s*var\(--item-muted-bg\)/)
  })

  it('有说明时图标贴顶并下沉 2px,对齐标题那一行', () => {
    expect(block('.item:has(.description) > .media {')).toMatch(/align-self:\s*flex-start/)
    expect(block('.item:has(.description) > .media {')).toMatch(/transform:\s*translateY\(var\(--item-media-nudge\)\)/)
    expect(token('item-media-nudge')).toBe('2px')
  })

  it('标题 14 中等、行高 1.375;说明最多两行、xs 档 12', () => {
    expect([resolve('item-title-fs'), resolve('item-title-fw'), resolve('item-title-lh')]).toEqual(['14px', '500', '1.375'])
    expect(resolve('item-desc-fs-xs')).toBe('12px')
    expect(block('.description {')).toMatch(/-webkit-line-clamp:\s*2/)
    expect(block(".item[data-size='xs'] .description {")).toMatch(/var\(--item-desc-fs-xs\)/)
  })

  it('第二个内容列不撑开,留给右侧的读数', () => {
    expect(block('.content + .content {')).toMatch(/flex:\s*none/)
  })
})
