import { beforeEach, describe, expect, it } from 'vitest'
import { useStageStore } from '../../stage/store'
import { contentFits } from '../../workbench/kinds'
import { CENTER_REGION, edgeRegion, floatRegion } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { leavesOf, makeLeaf, refIdsOf } from '../../workbench/tree'
import '../kinds'
import { pairRefOf } from '../kinds/pair-ref'
import { NEW_AUTOMATION_REF, sessionRefOf } from '../session-ref'

const LEFT = edgeRegion('left')
const RIGHT = edgeRegion('right')
const LIST = { kind: 'panel', key: 'sessions' }
const CHAT = sessionRefOf('s1')
const MAIN = sessionRefOf('main')
const FILE = { kind: 'file', key: '/w/a.txt' }

const store = () => useWorkbenchStore.getState()
const shown = (region: string) => (store().regions[region] ? refIdsOf(store().regions[region]) : [])
const seat = (regions: Record<string, ReturnType<typeof makeLeaf>>) => useWorkbenchStore.setState({ regions })

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
  useStageStore.setState(useStageStore.getInitialState())
  store().reset()
  seat({ [CENTER_REGION]: makeLeaf('c', [MAIN], 0), [LEFT]: makeLeaf('l', [LIST], 0) })
})

describe('会话消息页不进左架子', () => {
  it('会话、新会话页、新建自动化、装着会话的并排都不行;会话列表与文件照旧', () => {
    for (const ref of [CHAT, sessionRefOf(''), NEW_AUTOMATION_REF, pairRefOf(FILE, CHAT)]) {
      expect(contentFits(ref, LEFT)).toBe(false)
      for (const region of [CENTER_REGION, RIGHT, edgeRegion('bottom'), floatRegion('w')]) {
        expect(contentFits(ref, region)).toBe(true)
      }
    }
    expect(contentFits(LIST, LEFT)).toBe(true)
    expect(contentFits(FILE, LEFT)).toBe(true)
  })

  it('打开、挪进架子、插进标签条、分屏,哪条路都进不去,原来那一格不丢', () => {
    store().openRef(CHAT)
    const before = store().regions
    store().openRef(CHAT, { region: LEFT })
    store().moveRef(CHAT, LEFT)
    store().moveRefIntoLeaf(CHAT, 'l')
    store().splitWithRef('l', 'bottom', CHAT)
    store().splitLeaf('l', 'col', CHAT)
    useStageStore.getState().placeRef(CHAT, LEFT)
    expect(store().regions).toEqual(before)
  })

  it('装着会话的浮窗贴不到左边,能贴到右边', () => {
    seat({ ...store().regions, [floatRegion('w')]: makeLeaf('f', [FILE, CHAT], 0) } as never)
    useStageStore.getState().floatWindowToEdge('w', 'left')
    expect(shown(LEFT)).toEqual(['panel:sessions'])
    expect(shown(floatRegion('w'))).toHaveLength(2)
    useStageStore.getState().floatWindowToEdge('w', 'right')
    expect(shown(RIGHT)).toHaveLength(2)
  })

  it('旧布局里在左架子上的会话挪到中间末尾,中间正看着的不变,左架子其余照旧', () => {
    seat({ [CENTER_REGION]: makeLeaf('c', [MAIN], 0), [LEFT]: makeLeaf('l', [LIST, CHAT], 1) })
    store().seed()
    expect(shown(LEFT)).toEqual(['panel:sessions'])
    expect(shown(CENTER_REGION)).toEqual(['session:main', 'session:s1'])
    expect(leavesOf(store().regions[CENTER_REGION])[0].active).toBe(0)
  })

  it('左架子上只有会话时,挪走后那条架子就空了', () => {
    seat({ [CENTER_REGION]: makeLeaf('c', [MAIN], 0), [LEFT]: makeLeaf('l', [CHAT], 0) })
    store().seed()
    expect(store().regions[LEFT]).toBeUndefined()
    expect(shown(CENTER_REGION)).toContain('session:s1')
  })

  it('从左架子上藏起来的会话,请回来时落在中间', () => {
    useWorkbenchStore.setState({ hidden: [{ ref: CHAT, returnTo: { region: LEFT, leafId: 'l', index: 1 } }] })
    store().restoreHidden('session:s1')
    expect(shown(LEFT)).toEqual(['panel:sessions'])
    expect(shown(CENTER_REGION)).toContain('session:s1')
  })
})
