import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SettingsMock } from '../../SettingsMock'
import { DEFAULT_SETTINGS_PAGE, SETTINGS_PAGES } from '../pages'
import { openSettingsPage, useSettingsNav } from '../store'
import { useStageStore } from '../../../stage/store'


beforeEach(() => {
  act(() => useSettingsNav.setState({ page: DEFAULT_SETTINGS_PAGE }))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('设置页导航', () => {
  it('出厂停在通用页;导航行数 = 页表行数(旧后端下只有新后端才有的那几页不列,S4-c `nextOnly`)', () => {
    render(<SettingsMock />)
    expect(screen.getByTestId(`settings-page-${DEFAULT_SETTINGS_PAGE}`)).toBeTruthy()
    for (const page of SETTINGS_PAGES) {
      if (page.nextOnly) expect(screen.queryByTestId(`settings-nav-${page.id}`)).toBeNull()
      else expect(screen.getByTestId(`settings-nav-${page.id}`)).toBeTruthy()
    }
  })

  it('点「模型服务」那一行 → 那一页出现,而且 `aria-current` **只在一颗钮上**', async () => {
    render(<SettingsMock />)
    await act(async () => void fireEvent.click(screen.getByTestId('settings-nav-models')))

    expect(screen.getByTestId('settings-page-models')).toBeTruthy()
    expect(screen.queryByTestId(`settings-page-${DEFAULT_SETTINGS_PAGE}`)).toBeNull()

    const current = SETTINGS_PAGES.filter(
      (page) => screen.queryByTestId(`settings-nav-${page.id}`)?.getAttribute('aria-current') === 'page',
    )
    expect(current.map((p) => p.id)).toEqual(['models'])
  })

  it('`fill` 那一页不套 `.form` 外壳 —— 版式由页自述的那一格说了算', async () => {
    render(<SettingsMock />)
    await act(async () => void fireEvent.click(screen.getByTestId('settings-nav-models')))
    expect(screen.getByTestId('settings-page-models').getAttribute('data-layout')).toBe('fill')
    await act(async () => void fireEvent.click(screen.getByTestId('settings-nav-dock')))
    expect(screen.getByTestId('settings-page-dock').getAttribute('data-layout')).toBe('form')
  })

  it('**存档是不可信输入**:水合一份 `page: "nope"` 的存档 → 落回通用页', () => {
    window.localStorage.setItem(
      'onething.settings-nav',
      JSON.stringify({ state: { page: 'nope' }, version: 0 }),
    )
    act(() => void useSettingsNav.persist.rehydrate())
    expect(useSettingsNav.getState().page).toBe(DEFAULT_SETTINGS_PAGE)
    window.localStorage.removeItem('onething.settings-nav')
  })

  it('存档里是认得出的页名就照它水合(归一不是把人存的东西抹掉)', () => {
    window.localStorage.setItem(
      'onething.settings-nav',
      JSON.stringify({ state: { page: 'keymap' }, version: 0 }),
    )
    act(() => void useSettingsNav.persist.rehydrate())
    expect(useSettingsNav.getState().page).toBe('keymap')
    window.localStorage.removeItem('onething.settings-nav')
  })
})

describe('深链口 `openSettingsPage`', () => {
  it('换页 + 把设置召唤出来', () => {
    const summonRef = vi.fn(() => null)
    const summonItem = vi.fn()
    const spy = vi
      .spyOn(useStageStore, 'getState')
      .mockReturnValue({ summonRef, summonItem } as never)

    openSettingsPage('keymap')

    expect(useSettingsNav.getState().page).toBe('keymap')
    expect(summonItem).toHaveBeenCalledWith('settings')
    spy.mockRestore()
  })

  it('**已经开着时只去不收**:`reveal` 答得出住处就不再 `summonItem`', () => {
    const summonRef = vi.fn(() => 'shelf' as const)
    const summonItem = vi.fn()
    const spy = vi
      .spyOn(useStageStore, 'getState')
      .mockReturnValue({ summonRef, summonItem } as never)

    openSettingsPage('models')

    expect(useSettingsNav.getState().page).toBe('models')
    expect(summonRef).toHaveBeenCalledWith({ kind: 'panel', key: 'settings' }, 'reveal')
    expect(summonItem).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})
