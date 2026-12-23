import { describe, expect, it } from 'vitest'
import { migrateWorkbenchPersisted } from '../store'
import { CENTER_REGION, edgeRegion } from '../regions'

const LEFT = edgeRegion('left')

const archive = () => ({
  byWorkspace: {
    default: {
      regions: {
        [CENTER_REGION]: { kind: 'leaf', id: 'L1', tabs: [{ kind: 'session', key: 's-1' }], active: 0 },
        [LEFT]: {
          kind: 'leaf',
          id: 'L2',
          tabs: [
            { kind: 'panel', key: 'sessions' },
            { kind: 'dir', key: '/x' },
          ],
          active: 1,
        },
      },
      hidden: [{ ref: { kind: 'panel', key: 'sessions' }, at: 'edge:left' }],
      sessionCompanions: {},
    },
  },
})

const furniture = (out: unknown) => (out as ReturnType<typeof archive>).byWorkspace.default

describe('v7:会话列表从架子上搬走', () => {
  it('架子上与藏起来的那两格都丢掉,同一条架子上的目录树留着', () => {
    const next = furniture(migrateWorkbenchPersisted(archive(), 6))
    expect(next.regions[LEFT].tabs).toEqual([{ kind: 'dir', key: '/x' }])
    expect(next.hidden).toEqual([])
    expect(next.regions[CENTER_REGION].tabs).toEqual([{ kind: 'session', key: 's-1' }])
  })

  it('已经是 v7 的档案原样交回', () => {
    const now = archive()
    expect(migrateWorkbenchPersisted(now, 7)).toBe(now)
  })
})
