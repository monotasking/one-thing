import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../content/kinds'
import { findLeaf, makeLeaf } from '../../workbench/tree'
import { refId, registerContentKind, type ContentRef } from '../../workbench/kinds'
import { edgeRegion } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import {
  closeStageEntry,
  currentPlacementOf,
  isEntryOpen,
  isEntryVisible,
  leafIndexOfDrop,
  openPlacementOf,
  openStageItemAt,
  panelTabsOf,
  pressStageItem,
  setItemPlacement,
} from '../entries'
import { registerStageLauncher } from '../launchers'
import { panelRef } from '../panel-ref'
import { useStageStore } from '../store'
import { initialStageState } from '../transitions'

const KIND = 'entries-doc'
const LAUNCHER = 'entries-launcher'
const DOC: ContentRef = { kind: KIND, key: 'one' }
const dispose = vi.fn()
const open = vi.fn(() => useStageStore.getState().placeRef(DOC, edgeRegion('left')))

registerContentKind({
  id: KIND,
  singleton: false,
  title: (ref) => ({ text: ref.key }),
  icon: () => 'File',
  render: () => null,
  dispose,
})
registerStageLauncher(LAUNCHER, { open, residentKind: KIND })

const visible = (id: string) => isEntryVisible(id, useStageStore.getState(), useWorkbenchStore.getState())
const shelf = (side: 'left' | 'right' | 'bottom') => useStageStore.getState().shelves[side]
const regionIds = () => Object.keys(useWorkbenchStore.getState().regions)

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 1000, configurable: true })
  useWorkbenchStore.getState().reset()
  useStageStore.setState({ ...initialStageState })
  dispose.mockClear()
  open.mockClear()
})

describe('默认打开位置', () => {
  it.each([
    ['files', { kind: 'edge', side: 'left' }],
    ['diff', { kind: 'edge', side: 'left' }],
    ['terminal', { kind: 'edge', side: 'bottom' }],
    ['board', { kind: 'edge', side: 'right' }],
    ['browser', { kind: 'center' }],
    ['tasks', { kind: 'float' }],
    ['notifications', { kind: 'float' }],
    ['settings', { kind: 'float' }],
    ['workspace', { kind: 'float' }],
    ['apps', { kind: 'full' }],
  ])('%s', (id, placement) => {
    expect(openPlacementOf({}, id)).toEqual(placement)
  })
})

describe('点入口:看不见就开,看得见就收', () => {
  it('浮窗:开 → 收 → 再开', () => {
    pressStageItem('workspace')
    expect(visible('workspace')).toBe(true)
    pressStageItem('workspace')
    expect(visible('workspace')).toBe(false)
    pressStageItem('workspace')
    expect(visible('workspace')).toBe(true)
  })

  it('两扇浮窗都开着时两个入口都亮,点被压住的那一扇是收起它', () => {
    pressStageItem('workspace')
    pressStageItem('notifications')
    expect(visible('workspace')).toBe(true)
    expect(visible('notifications')).toBe(true)
    pressStageItem('workspace')
    expect(visible('workspace')).toBe(false)
    expect(visible('notifications')).toBe(true)
  })

  it('架子:收起时内容还在,再点回来是同一格', () => {
    pressStageItem(LAUNCHER)
    expect(visible(LAUNCHER)).toBe(true)
    pressStageItem(LAUNCHER)
    expect(shelf('left').collapsed).toBe(true)
    expect(visible(LAUNCHER)).toBe(false)
    expect(isEntryOpen(LAUNCHER)).toBe(true)
    pressStageItem(LAUNCHER)
    expect(shelf('left').collapsed).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('全屏:再点一次退出', () => {
    pressStageItem('apps')
    expect(useWorkbenchStore.getState().full).not.toBeNull()
    pressStageItem('apps')
    expect(useWorkbenchStore.getState().full).toBeNull()
  })
})

describe('换打开位置', () => {
  it('开着的立刻搬过去,并且记住', () => {
    pressStageItem(LAUNCHER)
    setItemPlacement(LAUNCHER, { kind: 'edge', side: 'right' })
    expect(regionIds()).toContain('edge:right')
    expect(currentPlacementOf(LAUNCHER)).toEqual({ kind: 'edge', side: 'right' })
    expect(openPlacementOf(useStageStore.getState().memory, LAUNCHER)).toEqual({ kind: 'edge', side: 'right' })
    expect(dispose).not.toHaveBeenCalled()
  })

  it('没开的只记住,不开', () => {
    setItemPlacement('board', { kind: 'float' })
    expect(isEntryOpen('board')).toBe(false)
    expect(openPlacementOf(useStageStore.getState().memory, 'board')).toEqual({ kind: 'float' })
    pressStageItem('board')
    expect(currentPlacementOf('board')).toEqual({ kind: 'float' })
  })

  it.each(['stage', 'full', 'float', 'center'] as const)('搬到 %s 再搬回左架子,内容还是那一份', (kind) => {
    pressStageItem(LAUNCHER)
    openStageItemAt(LAUNCHER, { kind })
    expect(currentPlacementOf(LAUNCHER)).toEqual({ kind })
    expect(visible(LAUNCHER)).toBe(true)
    openStageItemAt(LAUNCHER, { kind: 'edge', side: 'left' })
    expect(currentPlacementOf(LAUNCHER)).toEqual({ kind: 'edge', side: 'left' })
    expect(dispose).not.toHaveBeenCalled()
  })
})

describe('关闭', () => {
  it('启动瓦:内容真的收掉,入口不再亮', async () => {
    pressStageItem(LAUNCHER)
    await closeStageEntry(LAUNCHER)
    expect(isEntryOpen(LAUNCHER)).toBe(false)
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('只在全屏里的那一份也关得掉', async () => {
    pressStageItem(LAUNCHER)
    openStageItemAt(LAUNCHER, { kind: 'full' })
    await closeStageEntry(LAUNCHER)
    expect(useWorkbenchStore.getState().full).toBeNull()
    expect(isEntryOpen(LAUNCHER)).toBe(false)
  })
})

describe('架子上一次只显示一项', () => {
  const file: ContentRef = { kind: KIND, key: 'two' }
  const leaf = makeLeaf('L', [DOC, panelRef('board'), file], 0)

  it('只列出与当前那格同一项的标签', () => {
    expect(panelTabsOf(leaf, edgeRegion('left'))).toEqual([0, 2])
    expect(panelTabsOf({ ...leaf, active: 1 }, edgeRegion('left'))).toEqual([1])
  })

  it('中间照旧列出全部', () => {
    expect(panelTabsOf(leaf, 'center')).toEqual([0, 1, 2])
  })

  it('落点按看得见的次序换算回真实次序', () => {
    expect(leafIndexOfDrop(leaf, edgeRegion('left'), 1)).toBe(2)
    expect(leafIndexOfDrop(leaf, edgeRegion('left'), 2)).toBe(3)
  })

  it('同一条架子上开第二项,第一项换下去但不丢', () => {
    pressStageItem(LAUNCHER)
    openStageItemAt('notifications', { kind: 'edge', side: 'left' })
    expect(visible('notifications')).toBe(true)
    expect(visible(LAUNCHER)).toBe(false)
    const tree = useWorkbenchStore.getState().regions['edge:left']
    expect(tree.kind === 'leaf' && findLeaf(tree, tree.id)?.tabs.map(refId)).toContain(refId(DOC))
  })
})
