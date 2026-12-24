import { describe, expect, it } from 'vitest'
import { SHELF_MIN_THICKNESS, emptyShelves, migrateStagePersisted } from '../transitions'

const space = () => ({ memory: {}, floats: {}, floatOrder: [], shelves: emptyShelves() })
const migrate = (sidebar: unknown) =>
  migrateStagePersisted({ locale: 'zh', sidebar, byWorkspace: { default: space(), work: space() } }, 12) as {
    byWorkspace: Record<string, { shelves: ReturnType<typeof emptyShelves> }>
  }

describe('v12 → v13:左栏变回左架子', () => {
  it('左栏的宽度与收起态搬给每个空间的左架子,别的架子不动', () => {
    const out = migrate({ width: 312, collapsed: true })
    expect('sidebar' in out).toBe(false)
    for (const id of ['default', 'work']) {
      expect(out.byWorkspace[id].shelves.left).toEqual({ thickness: 312, collapsed: true })
      expect(out.byWorkspace[id].shelves.right).toEqual(emptyShelves().right)
    }
  })

  it('比架子下限还窄的左栏抬到下限', () => {
    expect(migrate({ width: 200, collapsed: false }).byWorkspace.default.shelves.left.thickness).toBe(SHELF_MIN_THICKNESS)
  })

  it('认不出的左栏记录给出厂宽度,展开着', () => {
    expect(migrate('garbage').byWorkspace.default.shelves.left).toEqual({
      thickness: emptyShelves().left.thickness,
      collapsed: false,
    })
  })
})
