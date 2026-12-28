import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { SpaceRecord } from '@shared/ipc/spaces'
import '../../content/kinds'
import { configureSpacesPort } from '../../data/spaces-port'
import { useKeymapStore } from '../../keymap/store'
import { initialKeymapState } from '../../keymap/transitions'
import { isEntryVisible } from '../../stage/entries'
import { useStageStore } from '../../stage/store'
import { useWorkbenchStore } from '../../workbench/store'
import { APPS_ITEM_ID, WORKSPACE_ITEM_ID } from '../../stage/items'
import { initialStageState } from '../../stage/transitions'
import { useWorkspacePalette } from '../../workspace/components/palette-hub'
import { useWorkspaceStore } from '../../workspace/store'
import { DEFAULT_SPACE_ID } from '../../workspace/types'
import { WorkspaceSwitcher } from '../WorkspaceSwitcher'

const DEFAULT: SpaceRecord = { id: DEFAULT_SPACE_ID, name: '默认', createdAt: 0, color: 'violet' }
const WORK: SpaceRecord = { id: 'ws-work', name: '工作', createdAt: 100, color: 'blue' }
const list = vi.fn(async () => ({ success: true, spaces: [DEFAULT, WORK] }))

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  useKeymapStore.setState({ ...initialKeymapState })
  useWorkspaceStore.getState().reset()
  useWorkspacePalette.setState({ open: false })
  list.mockClear()
  configureSpacesPort({
    ready: async () => undefined,
    list,
    create: async () => ({ success: false, error: 'not stubbed' }),
    update: async () => ({ success: true }),
    remove: async () => ({ success: true, removed: true }),
  })
})

const button = () => screen.getByTestId('entry-workspace')
const openMenu = () => act(() => void fireEvent.click(button()))

async function show() {
  await useWorkspaceStore.getState().load()
  render(<WorkspaceSwitcher />)
}

describe('左栏底部的一排工作区', () => {
  it('每个工作区一格,画名字的首字;当前那格有标记,切换后标记跟着走', async () => {
    await show()
    const spaces = () => screen.getByTestId('workspace-strip').querySelectorAll('button')
    expect([...spaces()].map((b) => b.textContent)).toEqual(['默', '工'])
    expect(button().getAttribute('aria-label')).toBe('工作区:默认')
    expect(button().className).toMatch(/violet/)
    act(() => useWorkspaceStore.getState().switchTo('ws-work'))
    expect(button().getAttribute('aria-label')).toBe('工作区:工作')
    expect([...spaces()].map((b) => b.getAttribute('aria-current'))).toEqual([null, 'true'])
  })

  it('点别的格直接切过去不开菜单,连点两下也不开;右键才开', async () => {
    await show()
    const work = screen.getByTestId('space-ws-work')
    act(() => void fireEvent.click(work, { detail: 1 }))
    act(() => void fireEvent.click(work, { detail: 2 }))
    expect(useWorkspaceStore.getState().currentId).toBe('ws-work')
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => void fireEvent.contextMenu(screen.getByTestId('space-default')))
    expect(screen.queryByRole('menu')).not.toBeNull()
    expect(useWorkspaceStore.getState().currentId).toBe('ws-work')
  })

  it('渲染它不取数,列表由开工序拉', async () => {
    render(<WorkspaceSwitcher />)
    await act(async () => undefined)
    expect(list).not.toHaveBeenCalled()
  })

  it('列表还没读到时有一格不带字的占位,菜单照样开得出来', () => {
    render(<WorkspaceSwitcher />)
    expect(button().textContent).toBe('')
    openMenu()
    expect(screen.getByTestId('entry-apps')).toBeTruthy()
  })
})

describe('点开的菜单', () => {
  it('列出每个工作区,当前那条勾上', async () => {
    await show()
    openMenu()
    const rows = screen.getAllByRole('menuitemradio')
    expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['true', 'false'])
  })

  it('点一行就切过去,菜单收掉', async () => {
    await show()
    openMenu()
    act(() => void fireEvent.click(screen.getAllByRole('menuitemradio')[1]))
    expect(useWorkspaceStore.getState().currentId).toBe('ws-work')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('「管理工作区」开出那块面,「新建工作区」交给命令面板', async () => {
    await show()
    openMenu()
    act(() => void fireEvent.click(screen.getByText('管理工作区…')))
    expect(useStageStore.getState().placements[WORKSPACE_ITEM_ID]).toEqual({ kind: 'stage' })
    openMenu()
    act(() => void fireEvent.click(screen.getByText('新建工作区')))
    expect(useWorkspacePalette.getState().open).toBe(true)
  })

  it('最后一行是「所有应用」,点它铺开那一屏,菜单收掉', async () => {
    await show()
    openMenu()
    expect(screen.getAllByRole('menuitem').at(-1)?.textContent).toBe('所有应用')
    act(() => void fireEvent.click(screen.getByTestId('entry-apps')))
    expect(isEntryVisible(APPS_ITEM_ID, useStageStore.getState(), useWorkbenchStore.getState())).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('序号注记读的是当下的绑定:出厂不绑就不画,绑上才画', async () => {
    await show()
    openMenu()
    expect(screen.queryAllByText(/(^|\+|⌥)1$/)).toHaveLength(0)
    act(() => useKeymapStore.setState({ overrides: { 'workspace.slot:1': [{ meta: true, alt: true, key: '1' }] } }))
    expect(screen.getAllByText(/(^|\+|⌥)1$/).length).toBeGreaterThan(0)
  })
})
