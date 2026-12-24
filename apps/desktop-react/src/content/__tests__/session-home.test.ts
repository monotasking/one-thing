import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedSessionsSource } from '../../data/__fixtures__/sessions'
import { FACTORY_SESSION_OPEN_MODE, useSessionOpenMode } from '../../data/session-open-mode'
import { useExposeStore } from '../../expose/store'
import { initialExposeState } from '../../expose/transitions'
import { useStageStore } from '../../stage/store'
import { CENTER_REGION, edgeRegion } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { leavesOf, refIdsOf } from '../../workbench/tree'
import '../kinds'
import { registerSessionHome } from '../session-home'
import { currentSessionOf } from '../session-ref'

const MAIN = 'os-expose'
const OTHER = 'os-compact'
const THREAD = 'os-search'
const THREAD_2 = 'os-dock'
const RIGHT = edgeRegion('right')
const LEFT = edgeRegion('left')

const shown = (region: string): string[] => {
  const tree = useWorkbenchStore.getState().regions[region]
  return tree ? refIdsOf(tree) : []
}
const enter = (id: string) => useExposeStore.getState().enterSession(id)
const originalWidth = window.innerWidth
const widen = (width: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
let unregister = () => {}

beforeEach(() => {
  seedSessionsSource()
  widen(1440)
  useExposeStore.setState({ ...initialExposeState })
  useSessionOpenMode.setState({ mode: FACTORY_SESSION_OPEN_MODE, byWorkspace: {} })
  useStageStore.setState(useStageStore.getInitialState())
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().seed()
  unregister = registerSessionHome((id) => (id === THREAD || id === THREAD_2 ? RIGHT : null))
  enter(MAIN)
})

afterEach(() => {
  unregister()
  widen(originalWidth)
})

describe('有自己缺省住处的会话', () => {
  it('开在右架子,中央区那条不动', () => {
    enter(THREAD)
    expect(shown(CENTER_REGION)).toEqual([`session:${MAIN}`])
    expect(shown(RIGHT)).toEqual([`session:${THREAD}`])
    expect(useStageStore.getState().shelves.right.collapsed).toBe(false)
  })

  it('再开一条顶替架子里那条,不越开越多', () => {
    enter(THREAD)
    enter(THREAD_2)
    expect(shown(CENTER_REGION)).toEqual([`session:${MAIN}`])
    expect(shown(RIGHT)).toEqual([`session:${THREAD_2}`])
  })

  it('已经开着就切过去,不搬家', () => {
    useStageStore.getState().placeRef({ kind: 'session', key: THREAD }, LEFT)
    enter(THREAD)
    expect(shown(LEFT)).toEqual(['panel:sessions', `session:${THREAD}`])
    expect(shown(RIGHT)).toEqual([])
  })

  it('人把它搬去左架子之后,下一条也开在那里', () => {
    useStageStore.getState().placeRef({ kind: 'session', key: THREAD }, LEFT)
    enter(THREAD_2)
    expect(shown(LEFT)).toEqual(['panel:sessions', `session:${THREAD_2}`])
    expect(shown(RIGHT)).toEqual([])
  })

  it('焦点在架子里那条上时点普通会话,仍开在中央区', () => {
    enter(THREAD)
    enter(OTHER)
    expect(shown(CENTER_REGION)).toEqual([`session:${OTHER}`])
    expect(shown(RIGHT)).toEqual([`session:${THREAD}`])
  })

  it('窗口窄得放不下架子时退回中央区', () => {
    widen(500)
    enter(THREAD)
    expect(shown(CENTER_REGION)).toEqual([`session:${THREAD}`])
    expect(shown(RIGHT)).toEqual([])
  })

  it('架子里亮着别的标签时,当前会话是中央区那条', () => {
    enter(THREAD)
    useWorkbenchStore.getState().openRef({ kind: 'file', key: '/a.ts' }, { region: RIGHT })
    const { regions, focusLeafId } = useWorkbenchStore.getState()
    expect(leavesOf(regions[RIGHT]!)[0]!.id).toBe(focusLeafId)
    expect(currentSessionOf(regions, focusLeafId)).toBe(MAIN)
  })
})
