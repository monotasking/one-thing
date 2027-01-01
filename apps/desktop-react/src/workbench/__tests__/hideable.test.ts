import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../store'
import { refId, registerContentKind, resetContentKinds } from '../kinds'
import { CENTER_REGION, floatRegion } from '../regions'
import { makeLeaf } from '../tree'
import type { ContentRef } from '../kinds'

/**
 * **藏不起来的种类**(`ContentKind.hideable === false`,2027-01-01 标签整理)。
 *
 * 用户原话「tab没有后台的,不能有关闭了浏览器tab还在的问题」。核心层只问这一格自述,
 * 所以夹具里没有网页:`page` 说藏不起来,`doc` 照旧藏得起来。
 */

const doc = (key: string): ContentRef => ({ kind: 'doc', key })
const page = (key: string): ContentRef => ({ kind: 'page', key })

let disposed: string[] = []

beforeEach(() => {
  disposed = []
  resetContentKinds()
  registerContentKind({
    id: 'doc',
    singleton: false,
    title: (ref) => ({ text: ref.key }),
    icon: () => 'File',
    render: () => null,
    dispose: (ref) => disposed.push(refId(ref)),
  })
  registerContentKind({
    id: 'page',
    singleton: true,
    hideable: false,
    title: (ref) => ({ text: ref.key }),
    icon: () => 'Globe',
    render: () => null,
    dispose: (ref) => disposed.push(refId(ref)),
  })
  useWorkbenchStore.getState().reset()
})

const store = () => useWorkbenchStore.getState()

describe('藏不起来的种类', () => {
  it('收起一整扇浮窗:藏得起来的进隐藏表,藏不起来的当场关掉', () => {
    const win = floatRegion('w1')
    useWorkbenchStore.setState({
      regions: {
        [CENTER_REGION]: makeLeaf('c1', [doc('main')], 0),
        [win]: makeLeaf('f1', [doc('notes'), page('p1')], 0),
      },
      hidden: [],
      focusLeafId: 'c1',
    })
    store().hideRegion(win)
    expect(store().hidden.map((entry) => refId(entry.ref))).toEqual([refId(doc('notes'))])
    expect(disposed).toEqual([refId(page('p1'))])
    expect(store().regions[win]).toBeUndefined()
  })

  it('别处还开着同一格就不关', () => {
    const win = floatRegion('w1')
    useWorkbenchStore.setState({
      regions: {
        [CENTER_REGION]: makeLeaf('c1', [doc('main'), page('p1')], 0),
        [win]: makeLeaf('f1', [page('p1')], 0),
      },
      hidden: [],
      focusLeafId: 'c1',
    })
    store().hideRegion(win)
    expect(disposed).toEqual([])
  })

  it('「隐藏标签」落到它身上 = 关掉它', () => {
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('c1', [doc('main'), page('p1')], 1) },
      hidden: [],
      focusLeafId: 'c1',
    })
    store().hideTab('c1', 1)
    expect(store().hidden).toEqual([])
    expect(disposed).toEqual([refId(page('p1'))])
  })

  it('会话删掉了,它名下收着的、别处不再开着的那几格一起清掉', () => {
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('c1', [doc('main'), page('p2')], 0) },
      hidden: [],
      focusLeafId: 'c1',
    })
    store().stashCompanionRef('own:s1', page('p1'))
    store().stashCompanionRef('own:s1', page('p2'))
    store().forgetCompanions(['own:s1'])
    expect(store().sessionCompanions['own:s1']).toBeUndefined()
    expect(disposed).toEqual([refId(page('p1'))])
  })
})
