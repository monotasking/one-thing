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

describe('v8:会话列表回到左架子', () => {
  it('左架子上已有的标签留着,会话列表排在最前并露脸', () => {
    const old = archive()
    old.byWorkspace.default.regions[LEFT].tabs = [{ kind: 'dir', key: '/x' }]
    old.byWorkspace.default.regions[LEFT].active = 0
    old.byWorkspace.default.hidden = []
    const next = furniture(migrateWorkbenchPersisted(old, 7))
    expect(next.regions[LEFT].tabs).toEqual([
      { kind: 'panel', key: 'sessions' },
      { kind: 'dir', key: '/x' },
    ])
    expect(next.regions[LEFT].active).toBe(0)
    expect(next.regions[CENTER_REGION].tabs).toEqual([{ kind: 'session', key: 's-1' }])
  })

  it('左架子空着的档案长出一条,里面只有会话列表', () => {
    const old = archive() as { byWorkspace: { default: { regions: Record<string, unknown> } } }
    delete old.byWorkspace.default.regions[LEFT]
    expect(furniture(migrateWorkbenchPersisted(old, 7)).regions[LEFT].tabs).toEqual([{ kind: 'panel', key: 'sessions' }])
  })

  it('已经摆着会话列表的不再多插一格', () => {
    expect(furniture(migrateWorkbenchPersisted(archive(), 7)).regions[LEFT].tabs).toHaveLength(2)
  })

  it('更老的档案也落在同一处,只有一份', () => {
    const next = furniture(migrateWorkbenchPersisted(archive(), 6))
    expect(next.regions[LEFT].tabs).toEqual([
      { kind: 'panel', key: 'sessions' },
      { kind: 'dir', key: '/x' },
    ])
    expect(next.hidden).toEqual([])
  })

  it('已经是 v8 的档案原样交回', () => {
    const now = archive()
    expect(migrateWorkbenchPersisted(now, 8)).toBe(now)
  })
})
