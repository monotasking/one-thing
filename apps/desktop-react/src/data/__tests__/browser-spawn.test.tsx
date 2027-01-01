import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureBrowserPort } from '../browser-port'
import type { BrowserPort, BrowserResourceEvent } from '../browser-port'
import {
  browserTabsQuery,
  onBrowserFact,
  resetBrowserSource,
  setBrowserTabAdopter,
  type BrowserTabsView,
} from '../browser-source'
import { useWorkbenchStore } from '../../workbench/store'
import { registerContentKind, resetContentKinds, refId } from '../../workbench/kinds'
import { makeLeaf, seatOfRefIn } from '../../workbench/tree'
import { CENTER_REGION } from '../../workbench/regions'
import { BROWSER_KIND, browserRef } from '../../content/browser/browser-ref'


const TAB = {
  id: 't1',
  url: 'https://search.test/q',
  title: 'search',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  zoomLevel: 0,
  active: true,
  profile: 'default',
}

interface Fake extends BrowserPort {
  reads: number
  facts: Array<(event: BrowserResourceEvent) => void>
  nextTable: BrowserTabsView
}

function fakePort(): Fake {
  const port: Fake = {
    reads: 0,
    facts: [],
    nextTable: { tabs: [{ ...TAB }], activeId: 't1' },
    ready: () => Promise.resolve(undefined),
    read: () => {
      port.reads += 1
      return Promise.resolve({ kind: 'ok', value: port.nextTable })
    },
    do: () => Promise.resolve({ kind: 'ok', text: 'done' }),
    onResourceEvent: (_prefix, cb) => {
      port.facts.push(cb)
      return () => { port.facts = port.facts.filter((x) => x !== cb) }
    },
    nativeView: undefined,
  }
  return port
}

let port: Fake

beforeEach(() => {
  resetBrowserSource()
  port = fakePort()
  configureBrowserPort(port)
})

afterEach(() => {
  resetBrowserSource()
  setBrowserTabAdopter(null)
  configureBrowserPort(undefined)
})

describe('`spawned`:页面自己开的那一格', () => {
  it('标脏 tabs,**先把表拉新再交给收养人**', async () => {
    await browserTabsQuery.ensure()
    const before = port.reads
    const seen: unknown[] = []
    setBrowserTabAdopter((spawn) => {
      seen.push({ ...spawn, reads: port.reads })
    })
    port.nextTable = { tabs: [{ ...TAB }, { ...TAB, id: 't2', url: 'https://video.test/w' }], activeId: 't2' }

    onBrowserFact({
      ref: 'browser:t2',
      event: 'spawned',
      payload: { id: 't2', url: 'https://video.test/w', openerId: 't1', background: false },
    })
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toEqual({ id: 't2', openerId: 't1', background: false, reads: before + 1 })
    expect(browserTabsQuery.get().data?.tabs.map((r) => r.id)).toEqual(['t1', 't2'])
  })

  it('`background` 原样递(⌘-click 那一档不抢人正看着的那一格)', async () => {
    await browserTabsQuery.ensure()
    const seen: boolean[] = []
    setBrowserTabAdopter((spawn) => { seen.push(spawn.background) })
    onBrowserFact({ ref: 'browser:t3', event: 'spawned', payload: { id: 't3', url: 'u', openerId: 't1', background: true } })
    await vi.waitFor(() => expect(seen).toEqual([true]))
  })

  it('`spawnBlocked`:今天只记一行,不标脏任何读数(那一下是页面按的,人没做任何事)', async () => {
    await browserTabsQuery.ensure()
    const spy = vi.spyOn(browserTabsQuery, 'invalidate')
    onBrowserFact({
      ref: 'browser:t1',
      event: 'spawnBlocked',
      payload: { openerId: 't1', url: 'https://evil.test/9' },
    })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('载荷缺 `openerId` = 认不出该摆哪儿 = 不摆(而不是瞎摆一处)', async () => {
    await browserTabsQuery.ensure()
    const adopt = vi.fn()
    setBrowserTabAdopter(adopt)
    onBrowserFact({ ref: 'browser:t4', event: 'spawned', payload: { id: 't4', url: 'u' } })
    await Promise.resolve()
    expect(adopt).not.toHaveBeenCalled()
  })
})

describe('启动就接上浏览器的事实流', () => {
  it('眼前一格网页都没有时也听得到 `spawned`(从前要等一片网页叶挂上才接,agent 开的网页没人摆)', async () => {
    const { startBrowserTabUpkeep } = await import('../../content/browser-launcher')
    expect(port.facts).toHaveLength(0)
    startBrowserTabUpkeep()
    await vi.waitFor(() => expect(port.facts).toHaveLength(1))
  })
})

describe('新开一格:交回的就是它自己', () => {
  it('照主进程那句回话里的 id 拿,不比表 —— 表里同时多出别人后台开的一格时也不会拿错', async () => {
    const { openBrowserTab, openedTabIdOf } = await import('../browser-source')
    expect(openedTabIdOf('browser:t9 → https://x.test/ [default]')).toBe('t9')
    expect(openedTabIdOf('browser:t9 (start page) [default]')).toBe('t9')
    expect(openedTabIdOf('done')).toBeNull()
    await browserTabsQuery.ensure()
    port.do = () => Promise.resolve({ kind: 'ok', text: 'browser:t9 (start page) [default]' })
    // agent 刚开的 t8 还没进界面缓存,它排在新开的 t9 前面。
    port.nextTable = { tabs: [{ ...TAB }, { ...TAB, id: 't8' }, { ...TAB, id: 't9' }], activeId: 't9' }
    await expect(openBrowserTab()).resolves.toBe('t9')
  })
})

describe('收养的落点:开它的那片叶的旁边', () => {
  beforeEach(() => {
    resetContentKinds()
    registerContentKind({
      id: BROWSER_KIND,
      singleton: true,
      title: (ref) => ({ text: ref.key }),
      icon: () => 'Globe',
      render: () => null,
    })
    useWorkbenchStore.getState().reset()
  })
  afterEach(() => { resetContentKinds() })

  async function place(background: boolean) {
    const opener = browserRef('t1')
    const other = browserRef('zzz')
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('leaf-1', [opener, other], 0) },
      hidden: [],
      focusLeafId: 'leaf-1',
    })
    const { placeBrowserTabNear } = await import('../../content/browser-launcher')
    placeBrowserTabNear('t1', 't2', background)
    const tree = useWorkbenchStore.getState().regions[CENTER_REGION]
    const leaf = tree && 'tabs' in tree ? tree : null
    return leaf
  }

  it('前台:插在开它的那一格**后面一位**,并且就是活动那一格', async () => {
    const leaf = await place(false)
    expect(leaf?.tabs.map((r) => refId(r))).toEqual([
      refId(browserRef('t1')),
      refId(browserRef('t2')),
      refId(browserRef('zzz')),
    ])
    expect(leaf?.active).toBe(1)
  })

  it('后台:标签条上多一格,而人正看着的那一格**不换**', async () => {
    const leaf = await place(true)
    expect(leaf?.tabs).toHaveLength(3)
    expect(refId(leaf!.tabs[leaf!.active])).toBe(refId(browserRef('t1')))
  })

  it('**开它的那一格不在屏上:照样摆,而且摆在前台**(2027-01-01:没有后台标签,摆成后台用户不知道它在哪)', async () => {
    const other = browserRef('zzz')
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('leaf-1', [other], 0) },
      hidden: [],
      focusLeafId: 'leaf-1',
    })
    const { placeBrowserTabNear } = await import('../../content/browser-launcher')
    placeBrowserTabNear('t1', 't2', true)
    const seat = seatOfRefIn(useWorkbenchStore.getState().regions, refId(browserRef('t2')))
    expect(seat).not.toBeNull()
    expect(seat?.active).toBe(true)
  })

  it('开它的那一格收在一条不在场的会话名下:新开的这一格跟它记在一起,不摆到眼前', async () => {
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('leaf-1', [browserRef('zzz')], 0) },
      hidden: [],
      focusLeafId: 'leaf-1',
    })
    useWorkbenchStore.getState().stashCompanionRef('own:s9', browserRef('t1'))
    const { placeBrowserTabNear } = await import('../../content/browser-launcher')
    placeBrowserTabNear('t1', 't2', false)
    expect(seatOfRefIn(useWorkbenchStore.getState().regions, refId(browserRef('t2')))).toBeNull()
    const seats = useWorkbenchStore.getState().sessionCompanions['own:s9']?.seats ?? []
    expect(seats.map((seat) => refId(seat.ref))).toEqual([refId(browserRef('t1')), refId(browserRef('t2'))])
  })

  it('agent 开的那一格:摆出来、点亮,焦点叶不挪(用户可能正在输入框里打字)', async () => {
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('leaf-1', [browserRef('zzz')], 0) },
      hidden: [],
      focusLeafId: 'leaf-1',
    })
    const { placeAgentTab } = await import('../../content/browser-launcher')
    placeAgentTab('t2')
    const seat = seatOfRefIn(useWorkbenchStore.getState().regions, refId(browserRef('t2')))
    expect(seat?.active).toBe(true)
    expect(useWorkbenchStore.getState().focusLeafId).toBe('leaf-1')
  })

  it('孤儿口径:别的会话名下收着的、全屏那一格都算有人要', async () => {
    const { offscreenBrowserTabs } = await import('../../content/browser-launcher')
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('leaf-1', [browserRef('t1')], 0) },
      hidden: [],
      focusLeafId: 'leaf-1',
    })
    useWorkbenchStore.getState().stashCompanionRef('own:s9', browserRef('t2'))
    useWorkbenchStore.setState({ full: { ref: browserRef('t3'), from: null } })
    expect(offscreenBrowserTabs(['t1', 't2', 't3', 't4'])).toEqual(['t4'])
  })

  it('孤儿口径:表里有、树上没有的那几格 —— 右键那一行照它画', async () => {
    const { offscreenBrowserTabs } = await import('../../content/browser-launcher')
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('leaf-1', [browserRef('t1')], 0) },
      hidden: [],
      focusLeafId: 'leaf-1',
    })
    expect(offscreenBrowserTabs(['t1', 't2', 't3'])).toEqual(['t2', 't3'])
    expect(offscreenBrowserTabs(['t1'])).toEqual([])
  })
})
