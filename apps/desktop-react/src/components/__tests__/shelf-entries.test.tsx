import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within as within2 } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { NEW_TAB_MENU_HOVER_MS, NEW_TAB_MENU_LEAVE_MS } from '../motion'
import { seedSessionsSource, SESSIONS } from '../../data/__fixtures__/sessions'
import { useExposeStore } from '../../expose/store'
import { initialExposeState } from '../../expose/transitions'
import { itemsOfEntry } from '../../stage/items'
import { useStageStore } from '../../stage/store'
import { setTileDot } from '../../stage/tile-dots'
import { notify } from '../../services/notify'
import { useNotifyStore } from '../../services/notify-store'
import { initialStageState } from '../../stage/transitions'
import { pinMacUserAgent } from '../../test/mac-ua'
import { focusTree } from '../../focus/registry'
import { CENTER_REGION, edgeRegion } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { refIdsOf } from '../../workbench/tree'

const visibleItems = (group: Parameters<typeof itemsOfEntry>[0]) => itemsOfEntry(group).filter((item) => !item.nextOnly)
const placements = () => useStageStore.getState().placements
const click = (testId: string) => act(() => void fireEvent.click(screen.getByTestId(testId)))
const collapse = () => act(() => useStageStore.getState().toggleShelfCollapsed('left'))

beforeEach(() => {
  pinMacUserAgent()
  useWorkbenchStore.getState().reset()
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  seedSessionsSource()
  useExposeStore.setState({ ...initialExposeState, currentSessionId: SESSIONS[0].id })
})

const within = (host: string, group: Parameters<typeof itemsOfEntry>[0]) => {
  const root = screen.getByTestId(host)
  return visibleItems(group).filter((item) => root.querySelector(`[data-testid="entry-${item.id}"]`)).map((item) => item.id)
}
const ids = (group: Parameters<typeof itemsOfEntry>[0]) => visibleItems(group).map((item) => item.id)
const expandButton = () => document.querySelector<HTMLElement>('[data-testid="topbar"] [data-shelf-toggle="left"]')
const expandDot = () => expandButton()?.closest('[data-dot-slot]')?.querySelector('[data-entry-dot]') ?? null
const settle = () => act(() => useNotifyStore.setState({ items: [] }))
const alarm = () => act(() => void notify({ level: 'warn', title: '没连上', source: 'test' }))

describe('入口按归属分开', () => {
  it('会话的工具在标题栏右上角,全局的在左架子底部', () => {
    render(<AppShell />)
    expect(within('topbar-trailing', 'session')).toEqual(ids('session'))
    expect(within('sidebar-foot', 'global')).toEqual(ids('global'))
    expect(screen.getByTestId('expose-nav').querySelector('[data-testid^="entry-"]')).toBeNull()
    expect(screen.getByRole('complementary', { name: '左架子' }).querySelector('[data-testid="entry-files"]')).toBeNull()
  })

  it('点图标打开,按下态跟着亮;再点一次收起', () => {
    render(<AppShell />)
    const button = () => screen.getByTestId('entry-notifications')
    expect(button().getAttribute('aria-pressed')).toBe('false')
    click('entry-notifications')
    expect(placements().notifications).toEqual({ kind: 'stage' })
    expect(button().getAttribute('aria-pressed')).toBe('true')
    click('entry-notifications')
    expect(button().getAttribute('aria-pressed')).toBe('false')
  })

  it('左架子收起后会话工具原地不动,底部那几颗跟着收走', () => {
    render(<AppShell />)
    collapse()
    expect(within('topbar-trailing', 'session')).toEqual(ids('session'))
    expect(document.querySelector('[data-shelf-body="left"]')?.hasAttribute('inert')).toBe(true)
  })
})

describe('展开左架子的钮替底部那几颗亮点', () => {
  beforeEach(settle)

  it('左架子收着时来了通知就亮,读过就灭', () => {
    render(<AppShell />)
    collapse()
    expect(expandDot()).toBeNull()
    alarm()
    expect(expandDot()).toBeTruthy()
    act(() => void useNotifyStore.getState().markAllRead())
    expect(expandDot()).toBeNull()
  })

  it('会话工具自己有事不牵连它', () => {
    render(<AppShell />)
    collapse()
    act(() => setTileDot('files', true))
    expect(screen.getByTestId('entry-files').parentElement?.querySelector('[data-entry-dot]')).toBeTruthy()
    expect(expandDot()).toBeNull()
    act(() => setTileDot('files', false))
  })
})

describe('窄窗口里的「更多」', () => {
  it('列着同一组会话工具,开着的那项打勾,点一下就打开', () => {
    render(<AppShell />)
    click('session-entries-more')
    expect(ids('session').map((id) => screen.getByTestId(`more-${id}`).getAttribute('aria-checked'))).toEqual(ids('session').map(() => 'false'))
    click('more-diff')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByTestId('entry-diff').getAttribute('aria-pressed')).toBe('true')
    click('session-entries-more')
    expect(screen.getByTestId('more-diff').getAttribute('aria-checked')).toBe('true')
  })

  it('里面有一项有事,钮上就亮点', () => {
    render(<AppShell />)
    const slot = () => screen.getByTestId('session-entries-more').parentElement!
    expect(slot().querySelector('[data-entry-dot]')).toBeNull()
    act(() => setTileDot('files', true))
    expect(slot().querySelector('[data-entry-dot]')).toBeTruthy()
    act(() => setTileDot('files', false))
  })
})

describe('入口的右键菜单', () => {
  const menuOn = (id: string) => act(() => void fireEvent.contextMenu(screen.getByTestId(`entry-${id}`)))
  const checked = () =>
    screen.getAllByRole('menuitemradio').filter((row) => row.getAttribute('aria-checked') === 'true')
      .map((row) => row.getAttribute('data-testid'))

  it('没开着也能改打开位置:勾在缺省那一档上,没有「关闭」', () => {
    render(<AppShell />)
    menuOn('diff')
    expect(checked()).toEqual(['place-edge:left'])
    expect(screen.queryByTestId('place-close')).toBeNull()
  })

  it('开着时选一档立刻搬过去,下次还开在那儿', () => {
    render(<AppShell />)
    click('entry-diff')
    menuOn('diff')
    click('place-edge:right')
    expect(placements().diff).toEqual({ kind: 'edge', side: 'right' })
    menuOn('diff')
    expect(checked()).toEqual(['place-edge:right'])
    click('place-close')
    expect(placements().diff).toBeUndefined()
    click('entry-diff')
    expect(placements().diff).toEqual({ kind: 'edge', side: 'right' })
  })

  it('设置与通知固定在自己的外框里,右键没有菜单', () => {
    render(<AppShell />)
    menuOn('settings')
    menuOn('notifications')
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('标签后面的「＋」', () => {
  it('列着新会话、浏览器、终端;标题栏右边不再有它们', () => {
    render(<AppShell />)
    expect(screen.queryByTestId('entry-terminal')).toBeNull()
    expect(screen.queryByTestId('entry-browser')).toBeNull()
    act(() => void fireEvent.keyDown(screen.getByTestId('new-tab'), { key: 'ArrowDown' }))
    for (const id of ['new-session', 'new-browser', 'new-terminal']) expect(screen.getByTestId(id)).toBeTruthy()
  })

  it('点一下跟着前一格新开同类,不弹菜单', async () => {
    render(<AppShell />)
    const refs = () => refIdsOf(useWorkbenchStore.getState().regions[CENTER_REGION])
    const before = refs().length
    await act(async () => void fireEvent.click(screen.getByTestId('new-tab')))
    expect(screen.queryByTestId('new-terminal')).toBeNull()
    expect(refs()).toHaveLength(before + 1)
    expect(refs().at(-1)).toMatch(/^session:/)
  })

  it('停住一会儿才弹出别的选项,移开就收', () => {
    vi.useFakeTimers()
    try {
      render(<AppShell />)
      const plus = screen.getByTestId('new-tab')
      const shown = () => screen.queryByTestId('new-terminal') !== null
      act(() => void fireEvent.pointerEnter(plus.closest('[data-nodrop]')!))
      act(() => void vi.advanceTimersByTime(NEW_TAB_MENU_HOVER_MS - 1))
      expect(shown()).toBe(false)
      act(() => void vi.advanceTimersByTime(1))
      expect(shown()).toBe(true)
      act(() => void fireEvent.pointerLeave(plus.closest('[data-nodrop]')!))
      act(() => void vi.advanceTimersByTime(NEW_TAB_MENU_LEAVE_MS))
      expect(shown()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('弹窗与小面板的外框', () => {
  it('设置:只有关闭钮,没有「更多」;点外面收起', () => {
    render(<AppShell />)
    click('entry-settings')
    const dialog = document.querySelector('[data-panel-kind="dialog"]')!
    expect(dialog.querySelector('[data-testid="panel-more"]')).toBeNull()
    expect(dialog.querySelector('[data-testid="panel-hide"]')).toBeTruthy()
    act(() => void fireEvent.mouseDown(dialog.parentElement!))
    expect(placements().settings).toBeUndefined()
  })

  it('通知:没有标题栏;点外面收,再点铃铛也收', () => {
    render(<AppShell />)
    const pop = () => screen.queryByTestId('panel-pop-notifications')
    click('entry-notifications')
    expect(pop()).toBeTruthy()
    expect(pop()!.querySelector('[data-testid="panel-hide"]')).toBeNull()
    act(() => void fireEvent.pointerDown(document.body))
    expect(pop()).toBeNull()
    click('entry-notifications')
    act(() => void fireEvent.pointerDown(screen.getByTestId('entry-notifications')))
    expect(pop()).toBeTruthy()
    click('entry-notifications')
    expect(pop()).toBeNull()
  })
})

const RIGHT = edgeRegion('right')
const rightTree = () => useWorkbenchStore.getState().regions[RIGHT]
const openRight = (id: string) => act(() => useStageStore.getState().openAs(id, { kind: 'edge', side: 'right' }))
const rightShelf = () => within2(document.querySelector<HTMLElement>('[data-shelf-body="right"]')!)
const closeOf = (id: string) => document.querySelector<HTMLElement>(`[data-shelf-body="right"] [data-tab-id="${id}"] [data-tab-close]`)!
const pressClose = () =>
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', metaKey: true, bubbles: true, cancelable: true })))

describe('右架子的标签', () => {
  it('每一格都有自己的 ×,关掉一格不动别的,关到最后一格架子就没了', async () => {
    render(<AppShell />)
    openRight('files')
    openRight('diff')
    expect(refIdsOf(rightTree())).toEqual(['panel:files', 'panel:diff'])
    await act(async () => void fireEvent.click(closeOf('panel:diff')))
    expect(refIdsOf(rightTree())).toEqual(['panel:files'])
    await act(async () => void fireEvent.click(closeOf('panel:files')))
    expect(rightTree()).toBeUndefined()
    expect(placements().files).toBeUndefined()
  })

  it('「＋」列着新内容和还没放进来的工具,选一样就多一格', () => {
    render(<AppShell />)
    openRight('files')
    act(() => void fireEvent.click(rightShelf().getByTestId('new-tab')))
    for (const id of ['new-session', 'new-browser', 'new-terminal', 'add-diff']) expect(screen.getByTestId(id)).toBeTruthy()
    expect(screen.queryByTestId('add-files')).toBeNull()
    click('add-diff')
    expect(refIdsOf(rightTree())).toEqual(['panel:files', 'panel:diff'])
  })
})

describe('⌘W 关掉眼前的弹窗', () => {
  it('设置与通知都收,身后的标签不动', () => {
    render(<AppShell />)
    const before = useWorkbenchStore.getState().regions
    for (const id of ['settings', 'notifications']) {
      click(`entry-${id}`)
      expect(placements()[id]).toBeTruthy()
      pressClose()
      expect(placements()[id]).toBeUndefined()
      expect(useWorkbenchStore.getState().regions).toEqual(before)
    }
    focusTree.reset()
  })
})
