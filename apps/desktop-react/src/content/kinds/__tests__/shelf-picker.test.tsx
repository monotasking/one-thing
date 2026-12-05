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

/**
 * **空架子那第一屏**(2026-11-24,用户「没有 Tab 的话,可以打开一个空的,然后选择一些
 * 应用,然后打开」)。
 *
 * 两条判据:①它自己是一种登记过的内容、每条边一份;②顶栏那颗右侧栏钮在**没有住户**
 * 时也是常驻的,点下去真的把这一栏的清单开出来,并从清单里选一个应用。
 */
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
    /*
     * 2026-11-25 用户:「空 sidebar 上选一个应用,希望在该 sidebar 上打开」。
     * 启动瓦(目录 / 终端 / 浏览器 / 改动)自己会挑住处,清单这一头只能把
     * 「开在这条边上」显式递进去 —— 这一例钉的就是那一递。
     */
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

  /*
   * 2026-11-25 用户:「点这个底部的 sidebar 的时候,它打开的是一个弹出来的窗口,而不是在底部打开的」。
   * 病根:底栏空着时那颗向下的钮走的是启动瓦自己的 `open()` —— 而 `open()` 按**位置记忆**
   * 摆(终端被拖成过浮窗就一直开成浮窗)。点的是「底栏」这颗钮,落点就该是这条边。
   */
  it('底栏空着时点顶栏那颗向下的钮:开在这条边,不按瓦自己的位置记忆弹成浮窗', () => {
    /*
     * 这一例要的「底栏默认住户」得是自己那一块:真实终端在模块作用域里登记过,而
     * `stageLauncherForShelf` 取**先登记**的那一条。清表之后登记一块只记账的,
     * 断的就是「这一下把落点递进去了没有」。
     */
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
