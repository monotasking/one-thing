import { beforeEach, describe, expect, it } from 'vitest'
import { homeTabOf, rememberHome } from '../home-tab'
import { registerContentKind, resetContentKinds } from '../kinds'
import { CENTER_REGION } from '../regions'
import { activate, leavesOf, makeLeaf, removeTab } from '../tree'
import type { ContentRef } from '../kinds'

const doc = (key: string): ContentRef => ({ kind: 'doc', key })
const talk = (key: string): ContentRef => ({ kind: 'talk', key })
const only = (tree: Parameters<typeof leavesOf>[0]) => leavesOf(tree)[0]

beforeEach(() => {
  resetContentKinds()
  const base = { singleton: false, icon: () => 'File', render: () => null }
  registerContentKind({ ...base, id: 'doc', title: (ref) => ({ text: ref.key }) })
  registerContentKind({
    ...base,
    id: 'talk',
    title: (ref) => ({ text: ref.key }),
    resident: { region: CENTER_REGION, seed: () => 'first' },
  })
})

describe('中间这条此刻跟着哪个会话', () => {
  const tabs = [talk('a'), doc('x'), talk('b')]

  it('看会话就是它;转去看文件,仍是刚才看的那个;标签顺序一格不动', () => {
    const onB = rememberHome(makeLeaf('leaf', tabs, 2))
    const onFile = rememberHome(activate(onB, 'leaf', 1))
    expect(homeTabOf(only(onFile))).toEqual(talk('b'))
    expect(only(onFile).tabs).toEqual(tabs)
    expect(rememberHome(onFile)).toBe(onFile)
  })

  it('没记过、或记着的那个已经关掉,就是第一个会话', () => {
    expect(homeTabOf(makeLeaf('leaf', tabs, 1))).toEqual(talk('a'))
    const closed = removeTab(activate(rememberHome(makeLeaf('leaf', tabs, 2)), 'leaf', 1), 'leaf', 2)
    expect(homeTabOf(only(closed))).toEqual(talk('a'))
  })
})
