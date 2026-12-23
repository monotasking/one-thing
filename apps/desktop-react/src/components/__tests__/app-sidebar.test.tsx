import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { seedSessionsSource, SESSIONS } from '../../data/__fixtures__/sessions'
import { useExposeStore } from '../../expose/store'
import { initialExposeState } from '../../expose/transitions'
import { itemsOfEntry } from '../../stage/items'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { pinMacUserAgent } from '../../test/mac-ua'
import { useWorkbenchStore } from '../../workbench/store'

const visibleItems = (group: Parameters<typeof itemsOfEntry>[0]) => itemsOfEntry(group).filter((item) => !item.nextOnly)
const placements = () => useStageStore.getState().placements
const click = (testId: string) => act(() => void fireEvent.click(screen.getByTestId(testId)))
const collapse = () => act(() => useStageStore.getState().setSidebarCollapsed(true))

beforeEach(() => {
  pinMacUserAgent()
  useWorkbenchStore.getState().reset()
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  seedSessionsSource()
  useExposeStore.setState({ ...initialExposeState, currentSessionId: SESSIONS[0].id })
})

describe('左栏', () => {
  it('会话、全局、底部三组入口都在左栏里', () => {
    render(<AppShell />)
    const sidebar = screen.getByTestId('app-sidebar')
    for (const group of ['session', 'global', 'foot'] as const) {
      for (const item of visibleItems(group)) {
        expect(sidebar.querySelector(`[data-testid="entry-${item.id}"]`), item.id).toBeTruthy()
      }
    }
  })

  it('点名字打开,按下态跟着亮;再点一次收起', () => {
    render(<AppShell />)
    const row = () => screen.getByTestId('entry-notifications')
    expect(row().getAttribute('aria-pressed')).toBe('false')
    click('entry-notifications')
    expect(placements().notifications).toEqual({ kind: 'float' })
    expect(row().getAttribute('aria-pressed')).toBe('true')
    click('entry-notifications')
    expect(row().getAttribute('aria-pressed')).toBe('false')
  })

  it('摊开时图标条够不着,收起后换成图标条', () => {
    render(<AppShell />)
    expect(screen.getByTestId('app-strip').hasAttribute('inert')).toBe(true)
    expect(screen.getByTestId('app-sidebar').hasAttribute('inert')).toBe(false)
    collapse()
    expect(screen.getByTestId('app-strip').hasAttribute('inert')).toBe(false)
    expect(screen.getByTestId('app-sidebar').hasAttribute('inert')).toBe(true)
  })
})

describe('图标条', () => {
  it('每颗图标钮都有名字,点它与点那一行是同一件事', () => {
    collapse()
    render(<AppShell />)
    for (const item of visibleItems('global')) {
      expect(screen.getByTestId(`rail-${item.id}`).getAttribute('aria-label'), item.id).toBeTruthy()
    }
    click('rail-notifications')
    expect(placements().notifications).toEqual({ kind: 'float' })
    expect(screen.getByTestId('rail-notifications').getAttribute('aria-pressed')).toBe('true')
  })

  it('搜索把左栏摊开,焦点落进会话列表', async () => {
    collapse()
    render(<AppShell />)
    await act(async () => void fireEvent.click(screen.getByTestId('strip-search')))
    expect(useStageStore.getState().sidebar.collapsed).toBe(false)
    expect(screen.getByTestId('app-sidebar').contains(document.activeElement)).toBe(true)
  })
})

describe('入口的右键菜单', () => {
  const menuOn = (id: string) => act(() => void fireEvent.contextMenu(screen.getByTestId(`entry-${id}`)))
  const checked = () =>
    screen.getAllByRole('menuitemradio').filter((row) => row.getAttribute('aria-checked') === 'true')
      .map((row) => row.getAttribute('data-testid'))

  it('没开着也能改打开位置:勾在缺省那一档上,没有「关闭」', () => {
    render(<AppShell />)
    menuOn('notifications')
    expect(checked()).toEqual(['place-float'])
    expect(screen.queryByTestId('place-close')).toBeNull()
  })

  it('开着时选一档立刻搬过去,下次还开在那儿', () => {
    render(<AppShell />)
    click('entry-notifications')
    menuOn('notifications')
    click('place-edge:right')
    expect(placements().notifications).toEqual({ kind: 'edge', side: 'right' })
    menuOn('notifications')
    expect(checked()).toEqual(['place-edge:right'])
    click('place-close')
    expect(placements().notifications).toBeUndefined()
    click('entry-notifications')
    expect(placements().notifications).toEqual({ kind: 'edge', side: 'right' })
  })
})
