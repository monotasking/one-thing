import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SquarePen } from '../../components/icons'
import { TOOLTIP_DELAY_MS } from '../../components/motion'
import { t } from '../../i18n'
import { Kbd } from '../../ui/Kbd'
import { NavFilter, NavRow } from './NavRows'
import { SectionHead } from './SectionHead'
import { SessionRow } from './SessionRow'

/**
 * 10-25 方案一在旧树几件身上加的可选格(导航行的旁注与菜单态、筛选行的输入框档与旁注、节头的「箭头紧跟名字」/
 * 动作常显 / 悬停提示、会话行的悬停提示、键帽的淡字形)。每一格都钉两头:给了是什么样,**不给时与从前逐字相同**
 * (旧树的 DOM 不许因为新列表多出一个属性)。
 */

describe('NavRow:旁注与菜单态', () => {
  it('不给就与从前一样:没有 aria-haspopup / aria-expanded,行里只有图标与字', () => {
    render(<NavRow icon={SquarePen} label="新会话" testId="row" onClick={() => {}} />)
    const row = screen.getByTestId('row')
    expect(row.hasAttribute('aria-haspopup')).toBe(false)
    expect(row.hasAttribute('aria-expanded')).toBe(false)
    expect(row.textContent).toBe('新会话')
  })

  it('给了:行尾多一格旁注,菜单态跟着 menuOpen', () => {
    const { rerender } = render(<NavRow icon={SquarePen} label="新会话" testId="row" hint={<Kbd look="plain">⌘N</Kbd>} menuOpen={false} onClick={() => {}} />)
    const row = screen.getByTestId('row')
    expect(row.querySelector('kbd')?.textContent).toBe('⌘N')
    expect(row.getAttribute('aria-haspopup')).toBe('menu')
    expect(row.getAttribute('aria-expanded')).toBe('false')
    rerender(<NavRow icon={SquarePen} label="新会话" testId="row" menuOpen onClick={() => {}} />)
    expect(row.getAttribute('aria-expanded')).toBe('true')
  })
})

describe('NavFilter:输入框那一档、静息那一行的字与旁注', () => {
  it('静息:字用给的那一句,旁注在行尾;带词收回时不画旁注(那一行说的是词)', () => {
    const { rerender } = render(
      <NavFilter searching={false} query="" placeholder="p" label="搜索" hint={<kbd>⌘F</kbd>} onOpen={() => {}} onQuery={() => {}} onKeyDown={() => {}} />,
    )
    expect(screen.getByTestId('expose-search-row').textContent).toBe('搜索⌘F')
    rerender(<NavFilter searching={false} query="abc" placeholder="p" label="搜索" hint={<kbd>⌘F</kbd>} onOpen={() => {}} onQuery={() => {}} onKeyDown={() => {}} />)
    expect(screen.getByTestId('expose-search-row').querySelector('kbd')).toBeNull()
  })

  it('size="sm":输入框是 sm 档;不给是 md 档(旧树)', () => {
    const { rerender, container } = render(
      <NavFilter searching query="" placeholder="p" size="sm" onOpen={() => {}} onQuery={() => {}} onKeyDown={() => {}} />,
    )
    const field = () => container.querySelector('[data-expose-search]')?.closest('[class*="sm"], [class*="md"]')
    expect(field()?.className).toMatch(/sm/)
    rerender(<NavFilter searching query="" placeholder="p" onOpen={() => {}} onQuery={() => {}} onKeyDown={() => {}} />)
    expect(field()?.className).toMatch(/md/)
  })
})

describe('SectionHead:箭头紧跟名字 / 动作常显 / 悬停提示', () => {
  const base = { id: 'dir:/w/a', label: { kind: 'text', text: 'a' } as const, active: false, onToggle: () => {} }

  it('不给就与从前一样:箭头在行尾,没有 data-caret / data-actions-shown', () => {
    render(<SectionHead {...base} expanded />)
    const head = screen.getByTestId('expose-section-dir:/w/a')
    expect(head.hasAttribute('data-caret')).toBe(false)
    expect(head.hasAttribute('data-actions-shown')).toBe(false)
    expect(head.lastElementChild?.tagName.toLowerCase()).toBe('svg')
  })

  it('after-label:箭头紧跟在名字后面(排在动作组之前),展开与收起是同一枚', () => {
    const { rerender } = render(<SectionHead {...base} expanded caret="after-label" actions={<span>+</span>} />)
    const head = screen.getByTestId('expose-section-dir:/w/a')
    const caret = head.querySelector('[data-section-caret]')
    expect(head.getAttribute('data-caret')).toBe('after-label')
    expect(caret?.previousElementSibling?.textContent).toBe('a')
    rerender(<SectionHead {...base} expanded={false} caret="after-label" actions={<span>+</span>} />)
    expect(head.querySelector('[data-section-caret]')).toBe(caret)
  })

  it('actionsShown 落成一格属性;指针进出组头时把组头的矩形交给悬停回调,不再自己画提示', () => {
    const onHoverStart = vi.fn()
    const onHoverEnd = vi.fn()
    render(<SectionHead {...base} expanded actionsShown onHoverStart={onHoverStart} onHoverEnd={onHoverEnd} />)
    const head = screen.getByTestId('expose-section-dir:/w/a')
    expect(head.hasAttribute('data-actions-shown')).toBe(true)
    fireEvent.pointerEnter(head)
    expect(onHoverStart).toHaveBeenCalledWith(head.getBoundingClientRect())
    fireEvent.pointerLeave(head)
    expect(onHoverEnd).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})

describe('SessionRow:悬停提示', () => {
  const props = {
    id: 'p1',
    title: '项目一',
    kind: 'chat' as const,
    projectName: null,
    time: '15:39',
    query: '',
    depth: 0 as const,
    level: 2,
    expandable: false,
    expanded: false,
    current: false,
    openState: null,
    active: false,
    menuOpen: false,
    renaming: false,
    showProject: false,
    t,
    onEnter: () => {},
    onToggleRoom: () => {},
    onDragPointerDown: () => {},
    onRestore: () => {},
    onRenameCommit: () => {},
    onRenameCancel: () => {},
  }

  it('给了 tip:悬停出提示(项目那一行的完整工作目录);不给就没有', () => {
    vi.useFakeTimers()
    try {
      const { unmount } = render(<SessionRow {...props} tip="/Users/me/code/site" />)
      fireEvent.mouseEnter(screen.getByTestId('session-row-p1'))
      act(() => void vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
      expect(screen.getByRole('tooltip').textContent).toBe('/Users/me/code/site')
      unmount()
      render(<SessionRow {...props} />)
      fireEvent.mouseEnter(screen.getByTestId('session-row-p1'))
      act(() => void vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
      expect(screen.queryByRole('tooltip')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Kbd:淡字那一形', () => {
  it('look="plain" 多一个类;缺省只有键帽那一个', () => {
    const { container, rerender } = render(<Kbd>⌘</Kbd>)
    const one = container.querySelector('kbd') as HTMLElement
    expect(one.classList).toHaveLength(1)
    rerender(<Kbd look="plain">⌘N</Kbd>)
    expect((container.querySelector('kbd') as HTMLElement).classList).toHaveLength(2)
  })
})
