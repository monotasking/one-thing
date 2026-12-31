import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerContentKind, resetContentKinds, refId } from '../kinds'
import { NavigateArrows } from '../NavigateArrows'
import { CENTER_REGION, edgeRegion, floatRegion } from '../regions'
import {
  cursorOf,
  historyOf,
  navigateBack,
  navigateForward,
  resetNavigateHistory,
  startNavigateHistory,
  stopNavigateHistory,
  useCanBack,
  useCanForward,
  useNavigateHistoryStore,
} from '../navigate-history'
import { findLeaf, leavesOf, seatOfRefIn } from '../tree'
import { regionOfLeafIn, useWorkbenchStore } from '../store'
import { useWorkspaceStore } from '../../workspace/store'
import { DEFAULT_SPACE_ID } from '../../workspace/types'
import type { ContentRef } from '../kinds'

/**
 * **「刚才看过什么」那本账**(2026-11-28)。
 *
 * 这一组钉的是六句判词(全文在 `navigate-history.ts` 文件头):
 *  ① **任一片叶**(中央 / 架子 / 浮窗)的活动格一变就记一条,连着去同一处只记一条;
 *     焦点搬家不记 —— 判据是「哪片叶的活动格换了人」;
 *  ② **关掉当前那一格**不产生新历史(活动格退回邻居不是一次「去别处」),
 *     **原位换掉一格**是导航,照样记 —— 这是缺省的「打开会话」那条路;
 *  ③ 回去的那一格已经不在树上:是被原位换掉的就**重开它、顶回原位**(种类自述的 `snapshot` / `restore`),被关掉的就跳过;
 *  ④ 后退之后再往新地方走,前进栈作废(浏览器语义);
 *  ⑤ 深度封顶,从**栈底**丢;
 *  ⑥ 按空间各一本,换空间不记一条。
 *
 * 夹具与 `close-ref.test.ts` 同一套:一个常驻的 `home`、一个普通的 `doc` ——
 * 本账一个种类名都不认识,产品里谁是谁与它无关。
 */

const doc = (key: string): ContentRef => ({ kind: 'doc', key })

const store = () => useWorkbenchStore.getState()
const reveal = vi.fn()

beforeEach(() => {
  resetContentKinds()
  registerContentKind({
    id: 'home',
    singleton: false,
    resident: { region: CENTER_REGION, seed: () => 'main' },
    title: (ref) => ({ text: ref.key }),
    icon: () => 'House',
    render: () => null,
  })
  registerContentKind({
    id: 'doc',
    singleton: false,
    title: (ref) => ({ text: ref.key }),
    icon: () => 'File',
    render: () => null,
  })
  store().reset()
  store().seed()
  useWorkspaceStore.setState({ spaces: [], currentId: DEFAULT_SPACE_ID })
  reveal.mockClear()
  stopNavigateHistory()
  useNavigateHistoryStore.setState({ bySpace: {} })
  resetNavigateHistory()
  startNavigateHistory({ reveal })
})

afterEach(() => {
  cleanup()
  stopNavigateHistory()
})

/**
 * 此刻焦点叶活动格的地址。与 `navigate-history.currentOf` **同一句回落**:
 * 焦点叶悬空 / 还没人点过时落中央区的第一片叶(冷启动那一形)。
 */
function currentTarget(): string | null {
  const st = store()
  const region = st.focusLeafId ? regionOfLeafIn(st.regions, st.focusLeafId) : null
  const tree = st.regions[region ?? CENTER_REGION]
  if (!tree) return null
  const leaf = (st.focusLeafId ? findLeaf(tree, st.focusLeafId) : null) ?? leavesOf(tree)[0]
  const tab = leaf?.tabs[leaf.active]
  return tab ? refId(tab) : null
}

/** 焦点叶上开着的每一格(重开之后看它摆回哪儿)。 */
function focusLeafTabs(): readonly string[] {
  const st = store()
  const region = st.focusLeafId ? regionOfLeafIn(st.regions, st.focusLeafId) : null
  const tree = st.regions[region ?? CENTER_REGION]
  const leaf = tree ? (st.focusLeafId ? findLeaf(tree, st.focusLeafId) : null) ?? leavesOf(tree)[0] : null
  return leaf ? leaf.tabs.map(refId) : []
}

describe('起点与记账', () => {
  it('起点是「此刻在看的那一格」——第一下后退才有地方去', () => {
    expect(historyOf()).toEqual(['home:main'])
    expect(cursorOf()).toBe(0)
  })

  it('开一格就压一条,当前跟着它走', () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    expect(historyOf()).toEqual(['home:main', 'doc:/a.ts'])
    expect(cursorOf()).toBe(1)
  })

  it('**起点(占位格)被第一次打开换掉时,它不留在账上**(否则退到头会重开一格「新会话」)', () => {
    const leaf = leavesOf(store().regions[CENTER_REGION])[0]
    store().replaceRef(leaf.id, { kind: 'home', key: 'main' }, doc('/a.ts'))
    expect(historyOf()).toEqual(['doc:/a.ts'])
    expect(cursorOf()).toBe(0)
  })

  it('起点换掉之后,再换一次就是一次导航 —— 后退回得去上一格(真机那条流)', async () => {
    const leaf = leavesOf(store().regions[CENTER_REGION])[0]
    store().replaceRef(leaf.id, { kind: 'home', key: 'main' }, doc('/a.ts'))
    store().replaceRef(leaf.id, doc('/a.ts'), doc('/b.ts'))
    expect(historyOf()).toEqual(['doc:/a.ts', 'doc:/b.ts'])
    expect((await navigateBack())?.target).toBe('doc:/a.ts')
    expect(currentTarget()).toBe('doc:/a.ts')
  })

  it('连着去同一处只记一条(第二次是激活,不是一次新的「去」)', () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    expect(historyOf()).toEqual(['home:main', 'doc:/a.ts'])
  })
})

/**
 * **导航 = 某一片叶的活动格换了人,不是焦点搬家**(2026-12-02)。
 *
 * 用户上一句报障「navigate 没用,没办法回到上一个 tab」的病根就是拿焦点当当前:
 * 点一下架子 / 面板,焦点搬过去,账上就记一条假的导航。现在判据改成「每一片叶的
 * 活动格变没变」——焦点搬动不记,而**其他窗口(架子 / 浮窗)里切 tab 照记**,
 * 这正是用户这一问「其他窗口的 tab 没有追踪吗」的答案。
 */
describe('导航的判据是每一片叶的活动格', () => {
  it('焦点搬到左架子 / 中央区本身不算一次导航', () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/shelf.ts'), { region: edgeRegion('left') })
    const before = historyOf()
    const shelfLeaf = leavesOf(store().regions[edgeRegion('left')])[0]
    const centerLeaf = leavesOf(store().regions[CENTER_REGION])[0]
    store().setFocusLeaf(shelfLeaf.id)
    store().setFocusLeaf(centerLeaf.id)
    expect(historyOf()).toEqual(before)
  })

  it('左架子里切 tab 也是导航;后退把它点亮并展开那一边', async () => {
    const region = edgeRegion('left')
    store().openRef(doc('/shelf-a.ts'), { region })
    store().openRef(doc('/shelf-b.ts'), { region })
    expect(historyOf()).toEqual(['home:main', 'doc:/shelf-a.ts', 'doc:/shelf-b.ts'])

    const step = await navigateBack()
    expect(step).toEqual({ target: 'doc:/shelf-a.ts', region, leafId: expect.any(String) })
    expect(reveal).toHaveBeenLastCalledWith(region)
    expect(currentTarget()).toBe('doc:/shelf-a.ts')
  })

  it('浮窗里切 tab 也是导航;后退把焦点带回那扇窗', async () => {
    const region = floatRegion('w1')
    store().openRef(doc('/float-a.ts'), { region })
    store().openRef(doc('/float-b.ts'), { region })
    expect(historyOf()).toEqual(['home:main', 'doc:/float-a.ts', 'doc:/float-b.ts'])

    const step = await navigateBack()
    expect(step).toEqual({ target: 'doc:/float-a.ts', region, leafId: expect.any(String) })
    expect(reveal).toHaveBeenLastCalledWith(region)
    expect(currentTarget()).toBe('doc:/float-a.ts')
  })

  it('把当前那一格拖到别的窗口不是一次「去别处」——账顶仍是它', () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })
    const before = historyOf()
    store().moveRef(doc('/b.ts'), edgeRegion('left'))
    expect(historyOf()).toEqual(before)
    expect(seatOfRefIn(store().regions, 'doc:/b.ts')?.region).toBe(edgeRegion('left'))
  })

  it('关掉别的窗口露脸的那一格不记账(它不是一次「去别处」)', () => {
    store().openRef(doc('/shelf.ts'), { region: edgeRegion('left') })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })
    const before = historyOf()
    store().closeRef(doc('/shelf.ts'))
    expect(historyOf()).toEqual(before)
  })

  it('关掉账顶那一格(浮窗整扇没了)时换成新的当前,不留一粒空账', () => {
    store().openRef(doc('/float.ts'), { region: floatRegion('w2') })
    expect(historyOf().at(-1)).toBe('doc:/float.ts')
    store().closeRef(doc('/float.ts'))
    expect(historyOf()).not.toContain('doc:/float.ts')
    expect(historyOf().at(-1)).toBe('home:main')
  })
})

describe('后退 / 前进', () => {
  it('来回走,走到头答 null(那颗钮因此是禁用的)', async () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })

    expect((await navigateBack())?.target).toBe('doc:/a.ts')
    expect(currentTarget()).toBe('doc:/a.ts')
    expect((await navigateBack())?.target).toBe('home:main')
    expect(currentTarget()).toBe('home:main')
    expect(await navigateBack()).toBeNull()

    expect((await navigateForward())?.target).toBe('doc:/a.ts')
    expect((await navigateForward())?.target).toBe('doc:/b.ts')
    expect(await navigateForward()).toBeNull()
  })

  it('后退之后再开别的,前进栈作废(浏览器语义)', async () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })
    await navigateBack()
    store().openRef(doc('/c.ts'), { region: CENTER_REGION })
    expect(historyOf()).toEqual(['home:main', 'doc:/a.ts', 'doc:/c.ts'])
    expect(await navigateForward()).toBeNull()
  })
})

describe('关掉与换掉', () => {
  it('关掉当前那一格不压新条,也不留在账上 —— 活动格退回邻居不是一次「去别处」', () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })
    store().closeRef(doc('/b.ts'))
    expect(historyOf()).toEqual(['home:main', 'doc:/a.ts'])
    expect(cursorOf()).toBe(1)
    expect(currentTarget()).toBe('doc:/a.ts')
  })

  it('**原位换掉一格是导航**:照样压一条,后退把它换回原位,标签数不变', async () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })
    const leafId = store().focusLeafId
    if (!leafId) throw new Error('夹具:应该有焦点叶')
    // 缺省「打开会话」走的就是这一句:同一片叶、同一个下标,换掉活动那一格。
    store().replaceRef(leafId, doc('/b.ts'), doc('/c.ts'))
    expect(historyOf()).toEqual(['home:main', 'doc:/a.ts', 'doc:/b.ts', 'doc:/c.ts'])
    expect(currentTarget()).toBe('doc:/c.ts')

    const before = focusLeafTabs().length
    expect((await navigateBack())?.target).toBe('doc:/b.ts')
    expect(currentTarget()).toBe('doc:/b.ts')
    expect(focusLeafTabs()).toContain('doc:/b.ts')
    expect(focusLeafTabs()).not.toContain('doc:/c.ts')
    expect(focusLeafTabs()).toHaveLength(before)

    expect((await navigateForward())?.target).toBe('doc:/c.ts')
    expect(focusLeafTabs()).not.toContain('doc:/b.ts')
    expect(focusLeafTabs()).toHaveLength(before)
  })

  it('关掉别处的一格:它仍在账上,但后退跳过它,不往标签栏里加格(找回关掉的格是 ⌘⇧T 的事)', async () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })
    store().closeRef(doc('/a.ts'))
    expect(historyOf()).toEqual(['home:main', 'doc:/a.ts', 'doc:/b.ts'])

    expect((await navigateBack())?.target).toBe('home:main')
    expect(currentTarget()).toBe('home:main')
    expect(focusLeafTabs()).not.toContain('doc:/a.ts')
  })

  it('藏着的那一格也算开着:后退把它请回来(实例不重建)', async () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    store().openRef(doc('/b.ts'), { region: CENTER_REGION })
    const seat = seatOfRefIn(store().regions, 'doc:/a.ts')
    if (!seat) throw new Error('夹具:a 应该开着')
    store().hideTab(seat.leafId, seat.index)
    expect(historyOf()).toEqual(['home:main', 'doc:/a.ts', 'doc:/b.ts'])

    expect((await navigateBack())?.target).toBe('doc:/a.ts')
    expect(currentTarget()).toBe('doc:/a.ts')
    expect(store().hidden.some((entry) => refId(entry.ref) === 'doc:/a.ts')).toBe(false)
    expect(reveal).toHaveBeenCalledWith(CENTER_REGION)
  })
})

describe('深度与空间', () => {
  it('超过 100 条从栈底丢,最新的那条还在', () => {
    for (let i = 0; i < 120; i += 1) store().openRef(doc(`/doc-${i}.ts`), { region: CENTER_REGION })
    const history = historyOf()
    expect(history).toHaveLength(100)
    expect(history[history.length - 1]).toBe('doc:/doc-119.ts')
    expect(history).not.toContain('home:main')
  })

  it('按空间各一本:换空间不记一条,两边互不干扰', async () => {
    store().openRef(doc('/a.ts'), { region: CENTER_REGION })
    expect(historyOf(DEFAULT_SPACE_ID)).toEqual(['home:main', 'doc:/a.ts'])

    act(() => useWorkspaceStore.setState({ currentId: 'other' }))
    expect(historyOf('other')).toEqual(['doc:/a.ts'])

    store().openRef(doc('/c.ts'), { region: CENTER_REGION })
    expect(historyOf('other')).toEqual(['doc:/a.ts', 'doc:/c.ts'])
    expect(historyOf(DEFAULT_SPACE_ID)).toEqual(['home:main', 'doc:/a.ts'])

    act(() => useWorkspaceStore.setState({ currentId: DEFAULT_SPACE_ID }))
    expect(cursorOf()).toBe(1)
    expect((await navigateBack())?.target).toBe('home:main')
  })
})

describe('两颗钮', () => {
  it('没地方可去时是禁用的;有账才亮', async () => {
    const { result } = renderHook(() => ({ back: useCanBack(), forward: useCanForward() }))
    expect(result.current).toEqual({ back: false, forward: false })
    await act(async () => store().openRef(doc('/a.ts'), { region: CENTER_REGION }))
    expect(result.current).toEqual({ back: true, forward: false })
    await act(async () => void (await navigateBack()))
    expect(result.current).toEqual({ back: false, forward: true })
  })

  it('点一下就是后退一格,点不了的时候点它什么都不发生', async () => {
    render(<NavigateArrows />)
    /*
     * **每一拍都重新取节点**,不留引用:`IconButton` 在禁用与可用之间换的是
     * 外层(可用的那颗包在 `Tooltip` 里),DOM 节点因此会换一个 —— 一个旧引用
     * 会把「已经换了」读成「没变」(首次跑这一组时逮到的)。
     */
    const back = () => screen.getByTestId('nav-back') as HTMLButtonElement
    const forward = () => screen.getByTestId('nav-forward') as HTMLButtonElement
    expect(back().disabled).toBe(true)
    fireEvent.click(back())
    expect(currentTarget()).toBe('home:main')

    act(() => store().openRef(doc('/a.ts'), { region: CENTER_REGION }))
    expect(back().disabled).toBe(false)
    fireEvent.click(back())
    await waitFor(() => expect(currentTarget()).toBe('home:main'))
    expect(forward().disabled).toBe(false)
    fireEvent.click(forward())
    await waitFor(() => expect(currentTarget()).toBe('doc:/a.ts'))
  })
})
