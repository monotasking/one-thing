import { describe, expect, it } from 'vitest'
import type { SegmentKind, SegmentModel } from '../../model/segments'
import type { BlockModel } from '../../model/blocks'
import '..'
import { registeredSegmentKinds, resolveSegment, type SegmentGeometry } from '../registry'


interface Row {
  liveForm: SegmentGeometry['liveForm']
  shrink: SegmentGeometry['shrink']
  prose: readonly (readonly [SegmentModel, boolean])[]
  origin: string
}

const PARAGRAPH: BlockModel = { kind: 'paragraph', inline: [{ type: 'text', text: '正文' }] }

const TABLE = {
  thinking: { liveForm: 'fixed', shrink: 'user-only', prose: [], origin: 'reasoning' },
  'rich-text': {
    liveForm: 'grow',
    shrink: 'never',
    prose: [
      [{ kind: 'rich-text', blocks: [PARAGRAPH], offsets: [0] }, true],
      [{ kind: 'rich-text', blocks: [], offsets: [] }, false],
    ],
    origin: 'text',
  },
  'tool-group': { liveForm: 'grow', shrink: 'user-only', prose: [], origin: 'tool-group' },
  research: { liveForm: 'grow', shrink: 'user-only', prose: [], origin: 'research' },
  compact: { liveForm: 'fixed', shrink: 'user-only', prose: [], origin: 'claim' },
  image: {
    liveForm: 'reserve',
    shrink: 'never',
    prose: [[{ kind: 'image', blob: { hash: 'h', bytes: 1 } }, true]],
    origin: 'image',
  },
} satisfies Record<SegmentKind, Row>

describe('每一种词汇都有 def,表上没有多出来的', () => {
  it('生产那张段表的 kind 集合 = 词汇', () => {
    expect([...registeredSegmentKinds()].sort()).toEqual(Object.keys(TABLE).sort())
  })
})

describe.each(Object.entries(TABLE) as [SegmentKind, Row][])('%s', (kind, row) => {
  const def = resolveSegment(kind)

  it(`几何:liveForm=${row.liveForm} / settle=same-height / shrink=${row.shrink}`, () => {
    expect(def.geometry).toEqual({ liveForm: row.liveForm, settle: 'same-height', shrink: row.shrink })
  })

  it(`产地:${row.origin}`, () => {
    if (row.origin === 'claim') {
      expect(def.claim).toBeTypeOf('function')
      expect(def.node).toBeUndefined()
      expect(def.produce).toBeUndefined()
    } else {
      expect(def.node).toBe(row.origin)
      expect(def.produce).toBeTypeOf('function')
      expect(def.claim).toBeUndefined()
    }
  })

  it(row.prose.length === 0 ? '不算正文(prose 缺席)' : '正文判据', () => {
    if (row.prose.length === 0) {
      expect(def.prose).toBeUndefined()
      return
    }
    for (const [model, expected] of row.prose) expect(def.prose?.(model)).toBe(expected)
  })
})
