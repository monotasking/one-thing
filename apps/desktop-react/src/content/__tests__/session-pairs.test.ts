import { beforeEach, describe, expect, it } from 'vitest'
import '../kinds'
import { sessionGroupIdsOfRowId, sessionPairsOf, unmergeSessionPair } from '../session-pairs'
import { pairRefOf } from '../kinds/pair-ref'
import { sessionRefOf } from '../session-ref'
import { refId } from '../../workbench/kinds'
import { CENTER_REGION, edgeRegion } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { makeLeaf, refIdsOf } from '../../workbench/tree'

const RIGHT = edgeRegion('right')
const pair = pairRefOf(sessionRefOf('a'), sessionRefOf('b'))

beforeEach(() => {
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.setState({ regions: { [CENTER_REGION]: makeLeaf('C'), [RIGHT]: makeLeaf('R', [pair]) } })
})

describe('并排的两条会话', () => {
  it('架子里并着的一对在列表里占一行', () => {
    expect(sessionPairsOf(useWorkbenchStore.getState().regions).map((entry) => entry.ids)).toEqual([['a', 'b']])
  })

  it('拆开以后是两格标签,列表不再合并', () => {
    unmergeSessionPair(refId(pair))
    const { regions } = useWorkbenchStore.getState()
    expect(refIdsOf(regions[RIGHT])).toEqual(['session:a', 'session:b'])
    expect(sessionPairsOf(regions)).toEqual([])
  })

  it('行 id 交得出两条会话', () => {
    expect(sessionGroupIdsOfRowId(refId(pair))).toEqual(['a', 'b'])
    expect(sessionGroupIdsOfRowId('session:a')).toBeNull()
  })
})
