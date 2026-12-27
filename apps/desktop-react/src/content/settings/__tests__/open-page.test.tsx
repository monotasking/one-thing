import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { openPlacementOf } from '../../../stage/entries'
import { APPS_ITEM_ID, NOTIFICATIONS_ITEM_ID, SETTINGS_ITEM_ID, STAGE_ITEMS, WORKSPACE_ITEM_ID } from '../../../stage/items'
import { useStageStore } from '../../../stage/store'
import { initialStageState } from '../../../stage/transitions'
import { useWorkbenchStore } from '../../../workbench/store'
import { OpenPage } from '../OpenPage'

const FIXED = [APPS_ITEM_ID, SETTINGS_ITEM_ID, WORKSPACE_ITEM_ID, NOTIFICATIONS_ITEM_ID]
const ROWS = STAGE_ITEMS.filter((item) => !item.nextOnly && !FIXED.includes(item.id))
const panel = (id: string) => screen.getByTestId(`open-place-${id}`)
const placeOf = (id: string) => panel(id).getAttribute('data-place')
const choose = (id: string, place: string) => {
  fireEvent.click(panel(id))
  fireEvent.click(screen.getByTestId(`open-place-choice-${place}`))
}

beforeEach(() => {
  useWorkbenchStore.getState().reset()
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
})

describe('设置页「打开位置」', () => {
  it('每个入口一块,弹窗、小面板与所有应用不列', () => {
    render(<OpenPage />)
    for (const item of ROWS) expect(panel(item.id), item.id).toBeTruthy()
    for (const id of FIXED) expect(screen.queryByTestId(`open-place-${id}`)).toBeNull()
  })

  it('出厂位置:目录与改动在左架子,终端在底架,浏览器在中间', () => {
    render(<OpenPage />)
    expect(['files', 'diff', 'terminal', 'browser'].map(placeOf)).toEqual([
      'edge:left', 'edge:left', 'edge:bottom', 'center',
    ])
  })

  it('从菜单里换一处就记住;开着的那一块立刻搬过去', () => {
    act(() => useStageStore.getState().openAs('search', { kind: 'float' }))
    render(<OpenPage />)
    choose('search', 'edge:right')
    choose('diff', 'edge:right')
    const { memory, placements } = useStageStore.getState()
    expect(openPlacementOf(memory, 'diff')).toEqual({ kind: 'edge', side: 'right' })
    expect(placements.search).toEqual({ kind: 'edge', side: 'right' })
    expect(placements.diff).toBeUndefined()
  })

  it('拖到另一处松手也记住,那一块画到新的地方', () => {
    render(<OpenPage />)
    const dataTransfer = { effectAllowed: '', setData: () => undefined }
    const zone = document.querySelector('[data-zone="edge:right"]')!
    fireEvent.dragStart(panel('terminal'), { dataTransfer })
    fireEvent.dragOver(zone, { dataTransfer })
    fireEvent.drop(zone, { dataTransfer })
    expect(openPlacementOf(useStageStore.getState().memory, 'terminal')).toEqual({ kind: 'edge', side: 'right' })
    expect(zone.contains(panel('terminal'))).toBe(true)
  })

  it('平时只有左中右下四处;有一项真放在浮窗时才多画那一处', () => {
    const zones = () => [...document.querySelectorAll('[data-zone]')].map((one) => one.getAttribute('data-zone'))
    for (const item of ROWS) act(() => useStageStore.getState().rememberPlacement(item.id, { kind: 'center' }))
    render(<OpenPage />)
    expect(zones()).toEqual(['edge:left', 'center', 'edge:right', 'edge:bottom'])
    choose('diff', 'float')
    expect(zones()).toEqual(['edge:left', 'center', 'edge:right', 'edge:bottom', 'float'])
  })
})
