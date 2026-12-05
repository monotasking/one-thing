import { describe, expect, it } from 'vitest'
import { sessionGroupIdsOfRowId, sessionGroupsOf, sessionSplitGroupOf } from '../session-pairs'
import { CENTER_REGION } from '../../workbench/regions'
import { makeLeaf } from '../../workbench/tree'
import type { PaneNode } from '../../workbench/tree'

const session = (id: string) => ({ kind: 'session', key: id })

function split(a: PaneNode, b: PaneNode): PaneNode {
  return { kind: 'split', id: 'split-1', dir: 'row', ratio: 50, a, b }
}

describe('sessionSplitGroupOf —— 多叶分屏也是列表的合并组', () => {
  it('中央区恰好两片叶、各看一条会话 → 交出左右两条 id', () => {
    const regions = {
      [CENTER_REGION]: split(makeLeaf('l', [session('a')]), makeLeaf('r', [session('b')])),
    }
    expect(sessionSplitGroupOf(regions)).toEqual({
      kind: 'split',
      ref: null,
      refId: 'split:a|b',
      ids: ['a', 'b'],
    })
    expect(sessionGroupsOf(regions).map((group) => group.ids)).toEqual([['a', 'b']])
  })

  it('一片叶 / 三片叶 / 有一片不是会话 → 都不折', () => {
    expect(sessionSplitGroupOf({ [CENTER_REGION]: makeLeaf('l', [session('a')]) })).toBeNull()
    const three = split(
      makeLeaf('l', [session('a')]),
      split(makeLeaf('r', [session('b')]), makeLeaf('r2', [session('c')])),
    )
    expect(sessionSplitGroupOf({ [CENTER_REGION]: three })).toBeNull()
    expect(
      sessionSplitGroupOf({ [CENTER_REGION]: split(makeLeaf('l', [session('a')]), makeLeaf('r', [])) }),
    ).toBeNull()
  })

  it('行 id 解析:`split:` 与 `pair:` 两族都交得出两条 id', () => {
    expect(sessionGroupIdsOfRowId('split:a|b')).toEqual(['a', 'b'])
    expect(sessionGroupIdsOfRowId('session:a')).toBeNull()
  })
})
