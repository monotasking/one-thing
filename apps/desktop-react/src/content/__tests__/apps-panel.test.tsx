import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AppsGrid, AppsPanel } from '../AppsPanel'
import { EntryMenuHost } from '../../components/entries/EntryMenu'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { APPS_ITEM_ID, STAGE_ITEMS } from '../../stage/items'
import { zh } from '../../i18n/zh'

const LISTED = STAGE_ITEMS.filter((item) => !item.nextOnly && item.id !== APPS_ITEM_ID)
const placements = () => useStageStore.getState().placements

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
})

describe('所有应用', () => {
  it('列全每一项,名字与入口同名;自己不列', () => {
    render(<AppsPanel />)
    for (const item of LISTED) {
      expect(screen.getByTestId(`apps-row-${item.id}`).textContent).toBe(zh[item.titleKey])
    }
    expect(screen.queryByTestId(`apps-row-${APPS_ITEM_ID}`)).toBeNull()
  })

  it('点一格就在它的位置上打开,这张格子让开', () => {
    act(() => useStageStore.getState().openAs(APPS_ITEM_ID, { kind: 'full' }))
    render(<AppsPanel />)
    act(() => void fireEvent.click(screen.getByTestId('apps-row-settings')))
    expect(placements().settings).toEqual({ kind: 'stage' })
    expect(placements()[APPS_ITEM_ID]).toBeUndefined()
  })

  it('右键一格能选打开位置,选完就开在那儿,这张格子让开', () => {
    act(() => useStageStore.getState().openAs(APPS_ITEM_ID, { kind: 'full' }))
    render(
      <>
        <AppsPanel />
        <EntryMenuHost />
      </>,
    )
    act(() => void fireEvent.contextMenu(screen.getByTestId('apps-row-search')))
    act(() => void fireEvent.click(screen.getByTestId('place-stage')))
    expect(placements().search).toEqual({ kind: 'stage' })
    expect(placements()[APPS_ITEM_ID]).toBeUndefined()
  })

  it('弹窗与小面板没有右键菜单;架子里挑一项时也不列它们', () => {
    const { unmount } = render(
      <>
        <AppsPanel />
        <EntryMenuHost />
      </>,
    )
    act(() => void fireEvent.contextMenu(screen.getByTestId('apps-row-settings')))
    expect(screen.queryByRole('menu')).toBeNull()
    unmount()
    render(<AppsGrid testId="picker" seatable onOpen={() => undefined} />)
    for (const id of ['settings', 'workspace', 'notifications']) expect(screen.queryByTestId(`apps-row-${id}`)).toBeNull()
    expect(screen.getByTestId('apps-row-files')).toBeTruthy()
  })
})
