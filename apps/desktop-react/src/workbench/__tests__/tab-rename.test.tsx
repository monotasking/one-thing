import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Tabs } from '../../ui/Tabs'
import { refId, registerContentKind, resetContentKinds } from '../kinds'
import { LeafStrip } from '../LeafStrip'
import { useTabRename } from '../tab-rename'
import type { ContentKind, ContentRef } from '../kinds'
import type { TabSpec } from '../../ui/Tabs'

/**
 * **身份格的 ⋯ 与原地改名**(2026-10-09,用户「顶栏的 title 不要背景色、不要下拉,
 * 给他一个 ⋯ 可以重命名即可」;正本 `docs/session-strip-2026-10.md`)。
 *
 * 用**自造的一种内容**而不是真的会话:这一组守的是机制(种类自述 `rename` → 标签条画 ⋯ /
 * 开小表 / 原地改名框 / 落定交回种类),会话那一行的写路由它自己的用例守。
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

describe('ui/Tabs:⋯ 是数据表驱动的一格事实', () => {
  const items: TabSpec[] = [
    { id: 'a', label: 'alpha', home: true, more: true },
    { id: 'b', label: 'beta' },
  ]

  it('只画在 `more` 的格上,而且宿主给了 onTabMore 才画', () => {
    const { container, rerender } = render(
      <Tabs items={items} activeId="a" look="soft" onSelect={() => {}} label="tabs" />,
    )
    expect(container.querySelectorAll('[data-tab-more]')).toHaveLength(0)
    const onTabMore = vi.fn()
    rerender(<Tabs items={items} activeId="a" look="soft" onSelect={() => {}} onTabMore={onTabMore} label="tabs" />)
    const more = container.querySelectorAll('[data-tab-more]')
    expect(more).toHaveLength(1)
    expect(more[0].closest('[data-tab-id]')?.getAttribute('data-tab-id')).toBe('a')
    fireEvent.click(more[0])
    expect(onTabMore).toHaveBeenCalledWith('a', expect.objectContaining({ x: expect.any(Number) }))
  })

  it('⋯ 不是控件(aria-hidden),点它不切标签', () => {
    const onSelect = vi.fn()
    const { container } = render(
      <Tabs items={items} activeId="b" look="soft" onSelect={onSelect} onTabMore={() => {}} label="tabs" />,
    )
    const more = container.querySelector('[data-tab-more]')!
    expect(more.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(more)
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('LeafStrip:⋯ → 「重命名」→ 原地改名框', () => {
  const r = ref('draft')
  const spec: TabSpec = { id: refId(r), label: '草稿', home: true, more: true }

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
    fireEvent.click(container.querySelector('[data-tab-more]')!)
    act(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    })
    return screen.getByTestId('tab-rename-input') as HTMLInputElement
  }

  it('小表里只有「重命名」一项', () => {
    const { container } = renderStrip()
    fireEvent.click(container.querySelector('[data-tab-more]')!)
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Rename'])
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
