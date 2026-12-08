import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { useWorkbenchStore } from '../../workbench/store'
import { leavesOf } from '../../workbench/tree'
import { refId } from '../../workbench/kinds'


const fileRef = (path: string) => ({ kind: 'file', key: path })
const win = () => screen.getAllByRole('dialog')[0] as HTMLElement
const treeOf = (region: string) => useWorkbenchStore.getState().regions[region]
const tabsOf = (region: string) =>
  leavesOf(treeOf(region)).flatMap((leaf) => leaf.tabs.map(refId))

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  useWorkbenchStore.getState().reset()
})

function openFloat(id: string) {
  act(() => useStageStore.getState().openAs(id, { kind: 'float' }))
}

describe('窗里并 tab / 分屏', () => {
  it('一扇窗装得下两格,tab 条就是它的标题栏', () => {
    render(<AppShell />)
    openFloat('files')
    act(() => useWorkbenchStore.getState().openRef(fileRef('/a.ts'), { region: 'float:files' }))

    expect(tabsOf('float:files')).toEqual(['panel:files', 'file:/a.ts'])
    expect(within(win()).getAllByRole('tab')).toHaveLength(2)
  })

  it('**一扇窗只有一条带子**:没有第二条 `<header>`(09-01 双檐判例的结构化)', () => {
    render(<AppShell />)
    openFloat('files')
    expect(win().querySelectorAll('[data-pane-chrome]')).toHaveLength(1)
    expect(win().querySelector('header')).toBeNull()
  })

  it('窗里分得了屏,而且兄弟叶那一格**还是同一个 DOM 节点**(零重挂)', () => {
    render(<AppShell />)
    openFloat('files')
    act(() => useWorkbenchStore.getState().openRef(fileRef('/a.ts'), { region: 'float:files' }))
    const kept = document.querySelector('[data-pane-tab="panel:files"]')

    const leafId = leavesOf(treeOf('float:files'))[0].id
    act(() => useWorkbenchStore.getState().splitLeaf(leafId, 'row'))

    expect(leavesOf(treeOf('float:files'))).toHaveLength(2)
    expect(document.querySelector('[data-pane-tab="panel:files"]')).toBe(kept)
  })
})

describe('那颗 ✕:关这扇窗 = 里面的标签全部隐藏', () => {
  it('两格都进隐藏表,各记自己的位置;窗随之没了', () => {
    render(<AppShell />)
    openFloat('files')
    act(() => useWorkbenchStore.getState().openRef(fileRef('/a.ts'), { region: 'float:files' }))

    fireEvent.click(within(win()).getByLabelText('关闭这扇窗'))

    expect(useStageStore.getState().floatOrder).toEqual([])
    expect(treeOf('float:files')).toBeUndefined()
    const hidden = useWorkbenchStore.getState().hidden
    expect(hidden.map((e) => refId(e.ref))).toEqual(['panel:files', 'file:/a.ts'])
    expect(hidden.map((e) => e.returnTo.index)).toEqual([0, 1])
  })

  it('隐藏之后**请得回来**,而且回到它原来那扇窗(矩形也还在)', () => {
    render(<AppShell />)
    openFloat('files')
    act(() => useWorkbenchStore.getState().openRef(fileRef('/a.ts'), { region: 'float:files' }))
    const rect = useStageStore.getState().floats.files

    fireEvent.click(within(win()).getByLabelText('关闭这扇窗'))
    act(() => useWorkbenchStore.getState().restoreHidden('file:/a.ts'))

    expect(tabsOf('float:files')).toEqual(['file:/a.ts'])
    expect(useStageStore.getState().floatOrder).toEqual(['files'])
    expect(useStageStore.getState().floats.files).toEqual(rect)
  })
})

describe('只对瓦说得通的那一件(叶菜单里)', () => {
  function leafMenu() {
    const chrome = win().querySelector('[data-pane-chrome]') as HTMLElement
    act(() => {
      fireEvent.contextMenu(chrome, { clientX: 10, clientY: 10 })
    })
    return screen.getByRole('menu', { name: '标签动作' })
  }

  it('活动那格不是瓦时,「上舞台」禁灰(不是画出来点了没反应);「钉到边」照旧活着', () => {
    render(<AppShell />)
    openFloat('files')
    act(() => useWorkbenchStore.getState().openRef(fileRef('/a.ts'), { region: 'float:files' }))
    const menu = leafMenu()
    expect(within(menu).getByText('钉到边').closest('button')).toHaveProperty('disabled', false)
    expect(within(menu).getByText('上舞台').closest('button')).toHaveProperty('disabled', true)
    act(() => {
      fireEvent.keyDown(menu, { key: 'Escape' })
    })
    act(() => {
      const leaf = leavesOf(treeOf('float:files'))[0]
      useWorkbenchStore.getState().activateTab(leaf.id, 0)
    })
    const again = leafMenu()
    expect(within(again).getByText('上舞台').closest('button')).toHaveProperty('disabled', false)
  })

  it('活动格是文件时点「钉到边 ▸ 右边」:整扇窗(瓦 + 文件)一起进右架子', () => {
    render(<AppShell />)
    openFloat('files')
    act(() => useWorkbenchStore.getState().openRef(fileRef('/a.ts'), { region: 'float:files' }))
    const menu = leafMenu()
    act(() => { fireEvent.click(within(menu).getByText('钉到边')) })
    const sub = screen.getByRole('menu', { name: '钉到边' })
    act(() => { fireEvent.click(within(sub).getByText('右边')) })
    expect(tabsOf('edge:right')).toEqual(['panel:files', 'file:/a.ts'])
    expect(useStageStore.getState().placements.files).toEqual({ kind: 'edge', side: 'right' })
    expect(useWorkbenchStore.getState().regions['float:files']).toBeUndefined()
  })
})
