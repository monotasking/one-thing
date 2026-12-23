import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { openPlacementOf } from '../../../stage/entries'
import { APPS_ITEM_ID, SETTINGS_ITEM_ID, STAGE_ITEMS } from '../../../stage/items'
import { useStageStore } from '../../../stage/store'
import { initialStageState } from '../../../stage/transitions'
import { useWorkbenchStore } from '../../../workbench/store'
import { OpenPage } from '../OpenPage'

const FIXED = [APPS_ITEM_ID, SETTINGS_ITEM_ID]
const ROWS = STAGE_ITEMS.filter((item) => !item.nextOnly && !FIXED.includes(item.id))
const select = (id: string) => screen.getByTestId(`open-place-${id}`) as HTMLSelectElement
const choose = (id: string, value: string) => act(() => void fireEvent.change(select(id), { target: { value } }))

beforeEach(() => {
  useWorkbenchStore.getState().reset()
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
})

describe('设置页「打开位置」', () => {
  it('每个入口一行,设置与所有应用不列', () => {
    render(<OpenPage />)
    for (const item of ROWS) expect(select(item.id), item.id).toBeTruthy()
    for (const id of FIXED) expect(screen.queryByTestId(`open-place-${id}`)).toBeNull()
  })

  it('出厂位置:目录与改动在左架子,终端在底架,浏览器在中间,通知是浮窗', () => {
    render(<OpenPage />)
    expect(['files', 'diff', 'terminal', 'browser', 'notifications'].map((id) => select(id).value)).toEqual([
      'edge:left', 'edge:left', 'edge:bottom', 'center', 'float',
    ])
  })

  it('改一行就记住;开着的那一块立刻搬过去', () => {
    act(() => useStageStore.getState().openAs('notifications', { kind: 'float' }))
    render(<OpenPage />)
    choose('notifications', 'edge:right')
    choose('diff', 'edge:right')
    const { memory, placements } = useStageStore.getState()
    expect(openPlacementOf(memory, 'diff')).toEqual({ kind: 'edge', side: 'right' })
    expect(placements.notifications).toEqual({ kind: 'edge', side: 'right' })
    expect(placements.diff).toBeUndefined()
  })
})
