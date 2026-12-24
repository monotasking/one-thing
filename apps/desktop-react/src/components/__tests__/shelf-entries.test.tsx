import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AppShell } from '../AppShell'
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
import { useWorkbenchStore } from '../../workbench/store'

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
    expect(placements().notifications).toEqual({ kind: 'float' })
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
    act(() => setTileDot('terminal', true))
    expect(screen.getByTestId('entry-terminal').parentElement?.querySelector('[data-entry-dot]')).toBeTruthy()
    expect(expandDot()).toBeNull()
    act(() => setTileDot('terminal', false))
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
    act(() => setTileDot('terminal', true))
    expect(slot().querySelector('[data-entry-dot]')).toBeTruthy()
    act(() => setTileDot('terminal', false))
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
