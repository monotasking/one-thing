import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../content/kinds'
import { findLeaf } from '../../workbench/tree'
import { refId, registerContentKind, type ContentRef } from '../../workbench/kinds'
import { edgeRegion } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import {
  closeStageEntry,
  currentPlacementOf,
  isEntryOpen,
  isEntryVisible,
  openPlacementOf,
  openStageItemAt,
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
    ['tasks', { kind: 'edge', side: 'right' }],
    ['notifications', { kind: 'stage' }],
    ['settings', { kind: 'stage' }],
    ['workspace', { kind: 'stage' }],
    ['apps', { kind: 'full' }],
  ])('%s', (id, placement) => {
    expect(openPlacementOf({}, id)).toEqual(placement)
  })
})

describe('点入口:看不见就开,看得见就收', () => {
  it.each(['todo', 'workspace', 'notifications'])('%s:开 → 收 → 再开', (id) => {
    setItemPlacement(id, { kind: 'float' })
    pressStageItem(id)
    expect(visible(id)).toBe(true)
    pressStageItem(id)
    expect(visible(id)).toBe(false)
    pressStageItem(id)
    expect(visible(id)).toBe(true)
  })

  it('两扇浮窗都开着时两个入口都亮,点被压住的那一扇是收起它', () => {
    setItemPlacement('todo', { kind: 'float' })
    setItemPlacement('music', { kind: 'float' })
    pressStageItem('todo')
    pressStageItem('music')
    expect(visible('todo')).toBe(true)
    expect(visible('music')).toBe(true)
    pressStageItem('todo')
    expect(visible('todo')).toBe(false)
    expect(visible('music')).toBe(true)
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

describe('一条架子放好几项', () => {
  it('同一条架子上开第二项,第一项退到后面的标签', () => {
    pressStageItem(LAUNCHER)
    openStageItemAt('todo', { kind: 'edge', side: 'left' })
    expect(visible('todo')).toBe(true)
    expect(visible(LAUNCHER)).toBe(false)
    const tree = useWorkbenchStore.getState().regions['edge:left']
    expect(tree.kind === 'leaf' && findLeaf(tree, tree.id)?.tabs.map(refId)).toContain(refId(DOC))
  })
})

describe('弹窗与小面板', () => {
  const FIXED = ['settings', 'workspace', 'notifications']
  const regionRefs = () =>
    Object.values(useWorkbenchStore.getState().regions).flatMap((tree) => (tree.kind === 'leaf' ? tree.tabs.map(refId) : []))

  it.each(FIXED)('%s:放到哪儿都还在自己的外框里,不进架子,也不记位置', (id) => {
    for (const placement of [{ kind: 'edge', side: 'right' }, { kind: 'float' }, { kind: 'center' }, { kind: 'full' }] as const) {
      openStageItemAt(id, placement)
      expect(currentPlacementOf(id)).toEqual({ kind: 'stage' })
      setItemPlacement(id, placement)
      expect(openPlacementOf(useStageStore.getState().memory, id)).toEqual({ kind: 'stage' })
    }
    useStageStore.getState().openAs(id, { kind: 'edge', side: 'right' })
    expect(regionRefs()).not.toContain(refId(panelRef(id)))
    expect(useStageStore.getState().memory[id]).toBeUndefined()
  })

  it('盖着的时候,架子上那一格的入口照旧亮', () => {
    pressStageItem(LAUNCHER)
    pressStageItem('settings')
    expect(visible('settings')).toBe(true)
    expect(visible(LAUNCHER)).toBe(true)
  })

  it('工具放成弹窗形态时照旧挡住后面的入口', () => {
    pressStageItem(LAUNCHER)
    openStageItemAt('todo', { kind: 'stage' })
    expect(visible(LAUNCHER)).toBe(false)
  })

  it('小面板开着时点别的入口:小面板收掉,那一项照常打开', () => {
    pressStageItem('notifications')
    pressStageItem('todo')
    expect(visible('notifications')).toBe(false)
    expect(visible('todo')).toBe(true)
  })
})
