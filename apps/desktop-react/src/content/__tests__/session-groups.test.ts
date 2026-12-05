import { beforeEach, describe, expect, it } from 'vitest'
import { unmergeSessionGroup, useSessionGroupsStore } from '../session-groups'

describe('分屏合并组那本账', () => {
  beforeEach(() => useSessionGroupsStore.setState({ groups: [] }))

  it('看见 A+B 就记下来;同一组重复看见不会重复记', () => {
    const store = useSessionGroupsStore.getState()
    store.observe(['a', 'b'])
    store.observe(['a', 'b'])
    expect(useSessionGroupsStore.getState().groups).toEqual([{ ids: ['a', 'b'] }])
  })

  it('新组与旧组重叠 → 新的替换旧的(A+B 之后拖成 B+C)', () => {
    const store = useSessionGroupsStore.getState()
    store.observe(['a', 'b'])
    store.observe(['b', 'c'])
    expect(useSessionGroupsStore.getState().groups).toEqual([{ ids: ['b', 'c'] }])
  })

  it('点「拆开合并」只摘这一组，别的不动', () => {
    const store = useSessionGroupsStore.getState()
    store.observe(['a', 'b'])
    store.observe(['c', 'd'])
    unmergeSessionGroup(['a', 'b'])
    expect(useSessionGroupsStore.getState().groups).toEqual([{ ids: ['c', 'd'] }])
  })

  it('删掉一条会话 → 它参与的组一起摘掉', () => {
    const store = useSessionGroupsStore.getState()
    store.observe(['a', 'b'])
    store.observe(['c', 'd'])
    store.forget('b')
    expect(useSessionGroupsStore.getState().groups).toEqual([{ ids: ['c', 'd'] }])
  })
})
