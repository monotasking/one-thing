import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { AppShell } from '../../../components/AppShell'
import { shelfPickerRef, shelfPickerSideOf, SHELF_PICKER_KIND } from '../shelf-picker-ref'
import { contentKindOf, refId } from '../../../workbench/kinds'
import { useStageStore } from '../../../stage/store'
import { initialStageState } from '../../../stage/transitions'
import { useWorkbenchStore } from '../../../workbench/store'
import { focusTree } from '../../../focus/registry'
import { registerStageLauncher, resetStageLaunchers } from '../../../stage/launchers'
import { NOTIFICATIONS_ITEM_ID } from '../../../stage/items'
import type { RegionId } from '../../../workbench/regions'
import '../index'

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  useWorkbenchStore.getState().reset()
})

afterEach(() => {
  focusTree.reset()
})

describe('空架子的应用清单', () => {
  it('登记在种类表上;一条边一份,key 是边名', () => {
    expect(contentKindOf(SHELF_PICKER_KIND)).toBeDefined()
    expect(shelfPickerSideOf(shelfPickerRef('right'))).toBe('right')
    expect(shelfPickerSideOf(shelfPickerRef('bottom'))).toBe('bottom')
    expect(shelfPickerSideOf({ kind: SHELF_PICKER_KIND, key: 'top' })).toBeNull()
  })

  it('右侧栏没有住户时那颗钮照旧在;点它开清单,选一个应用就落在这一栏里', () => {
    render(<AppShell />)
    const topbar = screen.getByTestId('topbar')
    const openRight = within(topbar).getByLabelText('展开右侧栏')
    fireEvent.click(openRight)

    const shelf = screen.getByRole('complementary', { name: '右侧栏' })
    expect(within(shelf).getByTestId('shelf-app-picker')).toBeTruthy()

    act(() => void within(shelf).getByTestId('shelf-app-open-settings').click())
    const leaf = useWorkbenchStore.getState().regions['edge:right']
    expect(leaf?.kind === 'leaf' && leaf.tabs.map(refId)).toContain('panel:settings')
    expect(within(screen.getByRole('complementary', { name: '右侧栏' })).getAllByText('设置').length).toBeGreaterThan(0)
  })

  it('选一块启动瓦:交给它自述的 openIn,落点是这条边', () => {
    const calls: RegionId[] = []
    const off = registerStageLauncher(NOTIFICATIONS_ITEM_ID, {
      open: () => {
        throw new Error('清单里选启动瓦不该走 open()')
      },
      openIn: (region) => calls.push(region),
    })
    try {
      render(<AppShell />)
      const topbar = screen.getByTestId('topbar')
      fireEvent.click(within(topbar).getByLabelText('展开右侧栏'))
      const shelf = screen.getByRole('complementary', { name: '右侧栏' })
      act(() => void within(shelf).getByTestId('shelf-app-open-notifications').click())
      expect(calls).toEqual(['edge:right'])
    } finally {
      off()
    }
  })

  it('底栏空着时点顶栏那颗向下的钮:开在这条边,不按瓦自己的位置记忆弹成浮窗', () => {
    resetStageLaunchers()
    const calls: Array<RegionId | 'open'> = []
    const off = registerStageLauncher(NOTIFICATIONS_ITEM_ID, {
      open: () => calls.push('open'),
      openIn: (region) => calls.push(region),
      shelf: 'bottom',
    })
    try {
      render(<AppShell />)
      act(() => void fireEvent.click(within(screen.getByTestId('topbar')).getByLabelText('展开底栏')))
      expect(calls).toEqual(['edge:bottom'])
    } finally {
      off()
      resetStageLaunchers()
    }
  })

  it('两颗钮都常驻:没有任何架子时顶栏尾格也有右与下', () => {
    render(<AppShell />)
    const trailing = screen.getByTestId('topbar-shelf-toggles-trailing')
    expect(
      within(trailing)
        .getAllByRole('button')
        .map((b) => b.getAttribute('data-shelf-toggle')),
    ).toEqual(['bottom', 'right'])
  })
})
