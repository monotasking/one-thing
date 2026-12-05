import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Tabs } from '../../ui/Tabs'
import { refId, registerContentKind, resetContentKinds } from '../kinds'
import { LeafStrip } from '../LeafStrip'
import { useTabRename } from '../tab-rename'
import type { ContentKind, ContentRef } from '../kinds'
import type { TabSpec } from '../../ui/Tabs'

/**
 * **点身份格的名字原地改名**(10-25 方案一「顶带左边就是名字……点一下原地变输入框」;它接替 10-09 那颗 ⋯ ——
 * 那颗 ⋯ 开出来的小表里只有「重命名」一项,同一项一直也在右键表里)。
 *
 * 用**自造的一种内容**而不是真的会话:这一组守的是机制(种类自述 `rename` → 标签条把那一格标成 `renamable` /
 * 选中时再点一下开原地改名框 / 落定交回种类),会话那一行的写路由它自己的用例守。
 */

const commit = vi.fn()
const doc: ContentKind = {
  id: 'rn-doc',
  singleton: false,
  title: (ref) => ({ text: ref.key }),
  icon: () => 'File',
  render: () => null,
  rename: { can: (ref) => ref.key !== 'locked', commit },
}
const ref = (key: string): ContentRef => ({ kind: 'rn-doc', key })

beforeEach(() => {
  resetContentKinds()
  registerContentKind(doc)
  commit.mockReset()
  useTabRename.setState({ leafId: null, tabId: null })
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    cb(0)
    return 0
  })
})

afterEach(() => {
  resetContentKinds()
  vi.restoreAllMocks()
})

/** 一次真的点击:先按下(标签条在这一拍记「按下时选中的是谁」),再 click。 */
function press(el: Element) {
  fireEvent.pointerDown(el, { button: 0 })
  fireEvent.click(el)
}

describe('ui/Tabs:名字可以就地改是数据表驱动的一格事实', () => {
  const items: TabSpec[] = [
    { id: 'a', label: 'alpha', home: true, renamable: true },
    { id: 'b', label: 'beta' },
  ]
  const tabOf = (container: HTMLElement, id: string) => container.querySelector(`[data-tab-id="${id}"]`)!

  it('只标在 `renamable` 的格上,而且宿主给了 onTabRename 才标;没有 ⋯ 那颗钮了', () => {
    const { container, rerender } = render(
      <Tabs items={items} activeId="a" look="soft" onSelect={() => {}} label="tabs" />,
    )
    expect(container.querySelectorAll('[data-tab-renamable]')).toHaveLength(0)
    rerender(<Tabs items={items} activeId="a" look="soft" onSelect={() => {}} onTabRename={() => {}} label="tabs" />)
    const marked = container.querySelectorAll('[data-tab-renamable]')
    expect(marked).toHaveLength(1)
    expect(marked[0].getAttribute('data-tab-id')).toBe('a')
    expect(container.querySelector('[data-tab-more]')).toBeNull()
  })

  it('选中的那一格:点一下 = 改名,不再「切到它」', () => {
    const onSelect = vi.fn()
    const onTabRename = vi.fn()
    const { container } = render(
      <Tabs items={items} activeId="a" look="soft" onSelect={onSelect} onTabRename={onTabRename} label="tabs" />,
    )
    press(tabOf(container, 'a'))
    expect(onTabRename).toHaveBeenCalledWith('a')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('没选中的那一格:点一下照旧是切到它(按下即激活之后 click 时它已选中,判据认的是按下那一刻)', () => {
    const onSelect = vi.fn()
    const onTabRename = vi.fn()
    const { container, rerender } = render(
      <Tabs items={items} activeId="b" look="soft" onSelect={onSelect} onTabRename={onTabRename} label="tabs" />,
    )
    const a = tabOf(container, 'a')
    fireEvent.pointerDown(a, { button: 0 })
    // 宿主的按下即激活:按下那一拍它就成了选中的那一格。
    rerender(<Tabs items={items} activeId="a" look="soft" onSelect={onSelect} onTabRename={onTabRename} label="tabs" />)
    fireEvent.click(a)
    expect(onSelect).toHaveBeenCalledWith('a')
    expect(onTabRename).not.toHaveBeenCalled()
  })

  it('键盘:选中的名字上按 ↵ = 改名;没选中的格 ↵ 照旧切过去', () => {
    const onSelect = vi.fn()
    const onTabRename = vi.fn()
    const { container } = render(
      <Tabs items={items} activeId="a" look="soft" onSelect={onSelect} onTabRename={onTabRename} label="tabs" />,
    )
    fireEvent.keyDown(tabOf(container, 'a'), { key: 'Enter' })
    expect(onTabRename).toHaveBeenCalledWith('a')
    fireEvent.keyDown(tabOf(container, 'b'), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('b')
  })

  it('不是从按下开始的 click(程序发的)照旧是「切到它」', () => {
    const onSelect = vi.fn()
    const onTabRename = vi.fn()
    const { container } = render(
      <Tabs items={items} activeId="a" look="soft" onSelect={onSelect} onTabRename={onTabRename} label="tabs" />,
    )
    fireEvent.click(tabOf(container, 'a'))
    expect(onSelect).toHaveBeenCalledWith('a')
    expect(onTabRename).not.toHaveBeenCalled()
  })
})

describe('LeafStrip:点一下选中的名字 → 原地改名框', () => {
  const r = ref('draft')
  const spec: TabSpec = { id: refId(r), label: '草稿', home: true, renamable: true }

  function renderStrip() {
    return render(
      <LeafStrip
        tabs={[spec]}
        activeId={spec.id}
        label="tabs"
        chromeId="leaf-1"
        onSelect={() => {}}
        onClose={() => {}}
      />,
    )
  }

  function openRename(container: HTMLElement) {
    act(() => {
      press(container.querySelector(`[data-tab-id="${spec.id}"]`)!)
    })
    return screen.getByTestId('tab-rename-input') as HTMLInputElement
  }

  it('没有那张只有一项的小表了:点名字直接开框', () => {
    const { container } = renderStrip()
    openRename(container)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('↵ 落定:去掉首尾空白,交给种类自述的 commit,框收起', () => {
    const { container } = renderStrip()
    const input = openRename(container)
    expect(input.value).toBe('草稿')
    fireEvent.change(input, { target: { value: '  新名字  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(commit).toHaveBeenCalledWith(r, '新名字')
    expect(screen.queryByTestId('tab-rename-input')).toBeNull()
  })

  it('Esc 收回:不写,框收起', () => {
    const { container } = renderStrip()
    const input = openRename(container)
    fireEvent.change(input, { target: { value: '别的' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(commit).not.toHaveBeenCalled()
    expect(screen.queryByTestId('tab-rename-input')).toBeNull()
  })

  it('空串或没改:当收回,不写', () => {
    const { container } = renderStrip()
    let input = openRename(container)
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    input = openRename(container)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(commit).not.toHaveBeenCalled()
  })
})

describe('还没有名字的那一格:不标 renamable,也不开改名框', () => {
  it('label 是空串 → 即便种类改得动、宿主也接了那一口,也不画可改名的标记', () => {
    const { container } = render(
      <Tabs
        items={[{ id: 'a', label: '', home: true, renamable: true }]}
        activeId="a"
        look="soft"
        onSelect={() => {}}
        onTabRename={() => {}}
        label="tabs"
      />,
    )
    expect(container.querySelector('[data-tab-renamable]')).toBeNull()
    expect(container.querySelector('[data-tab-untitled]')).not.toBeNull()
  })
})

/**
 * **原地改名:文字大小 / 位置不变**(2026-11-26 用户原话)。
 *
 * jsdom 不排版,所以这一条守的是**样式表源文本**那一半(照 `tabs-preview.test.tsx`
 * 的先例);量矩形与抄字形那一半在 `LeafStrip.TabRename` 上,`data-tab-label` 是
 * 它的取件口。
 */
describe('原地改名:输入框只替掉 title 那一段', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const css = readFileSync(path.join(here, '..', 'LeafStrip.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )

  it('输入框的内衬 / 边框归 0、底透明:文字的起点与静息标题同一处', () => {
    const rule = /\.chrome \.renameInput\s*\{([^}]*)\}/.exec(css)
    expect(rule).not.toBeNull()
    expect(rule![1]).toContain('padding-inline: 0')
    expect(rule![1]).toContain('border: 0')
    expect(rule![1]).toContain('background: transparent')
  })

  it('只藏名字那一段与 ✕;面包屑的项目那一段留在原地', () => {
    expect(css).toMatch(/\[data-tab-renaming\] \[data-tab-label\]/)
    expect(css).toMatch(/\[data-tab-renaming\] \[data-tab-close\]/)
    // 上一版那句「藏整格 tab 的所有孩子」必须不再存在。
    expect(css).not.toMatch(/\[data-tab-renaming\]\s*>\s*\*/)
  })
})
