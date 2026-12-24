import { beforeEach, describe, expect, it } from 'vitest'
import '../../content/kinds'
import { refId } from '../../workbench/kinds'
import { leavesOf } from '../../workbench/tree'
import { useWorkbenchStore } from '../../workbench/store'
import { toggleShelf } from '../shelf-toggle'
import { useStageStore } from '../store'
import { initialStageState } from '../transitions'
import type { ShelfSide } from '../types'

const tabsOn = (side: ShelfSide) => {
  const tree = useWorkbenchStore.getState().regions[`edge:${side}`]
  return tree ? leavesOf(tree).flatMap((leaf) => leaf.tabs.map(refId)) : []
}
const collapsed = (side: ShelfSide) => useStageStore.getState().shelves[side].collapsed

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 1000, configurable: true })
  useWorkbenchStore.getState().reset()
  useStageStore.setState({ ...initialStageState })
})

describe('栏位开关', () => {
  it('有内容:收起再展开,标签一格不动', () => {
    const before = tabsOn('left')
    toggleShelf('left')
    expect(collapsed('left')).toBe(true)
    toggleShelf('left')
    expect(collapsed('left')).toBe(false)
    expect(tabsOn('left')).toEqual(before)
  })

  it('左架子空着:把会话列表请回来', () => {
    useStageStore.getState().closeShelf('left')
    expect(tabsOn('left')).toEqual([])
    toggleShelf('left')
    expect(tabsOn('left')).toEqual(['panel:sessions'])
  })

  it('右架子空着、没有常住的一项:给一页选应用', () => {
    toggleShelf('right')
    expect(tabsOn('right')).toHaveLength(1)
    expect(tabsOn('right')[0]).toMatch(/shelf-picker/)
  })
})
