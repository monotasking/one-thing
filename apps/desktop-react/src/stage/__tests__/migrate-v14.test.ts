import { describe, expect, it } from 'vitest'
import { migrateWorkbenchPersisted } from '../../workbench/store'
import { migrateStagePersisted, STAGE_PERSIST_VERSION } from '../transitions'

const rect = { x: 10, y: 20, w: 600, h: 400 }

const stageV13 = () => ({
  byWorkspace: {
    default: {
      floats: { settings: rect, notifications: rect, board: rect },
      floatOrder: ['settings', 'board'],
      memory: {
        settings: { kind: 'float' },
        workspace: { kind: 'edge', side: 'right', index: 0 },
        notifications: { kind: 'float' },
        tasks: { kind: 'float' },
        board: { kind: 'float' },
      },
    },
    other: { memory: { tasks: { kind: 'edge', side: 'left', index: 0 } } },
  },
})

const panel = (key: string) => ({ kind: 'panel', key })
const leaf = (id: string, ...tabs: unknown[]) => ({ kind: 'leaf', id, tabs, active: 0 })

const benchV8 = () => ({
  byWorkspace: {
    default: {
      regions: {
        center: leaf('C', { kind: 'session', key: 's1' }),
        'edge:right': leaf('R', panel('notifications'), panel('board'), panel('tasks')),
        'float:settings': leaf('S', panel('settings'), { kind: 'file', key: '/a.ts' }),
        'float:tasks': leaf('T', panel('tasks')),
      },
      hidden: [{ ref: panel('workspace'), returnTo: { region: 'edge:left' } }, { ref: panel('board'), returnTo: { region: 'edge:right' } }],
    },
  },
})

describe('v14:设置、工作区、通知不再是窗也不是标签', () => {
  it('形态机:它们的矩形与记忆清掉,任务只忘掉浮窗那一格,别的不动', () => {
    const out = migrateStagePersisted(stageV13(), 13) as ReturnType<typeof stageV13>
    expect(out.byWorkspace.default).toEqual({ floats: { board: rect }, floatOrder: ['board'], memory: { board: { kind: 'float' } } })
    expect(out.byWorkspace.other).toEqual(stageV13().byWorkspace.other)
    expect(migrateStagePersisted(out, STAGE_PERSIST_VERSION)).toBe(out)
  })

  it('拼贴台:它们的标签摘掉,同一扇窗里的文件留下;架子上的任务留下,自己那扇浮窗里的摘掉', () => {
    const out = migrateWorkbenchPersisted(benchV8(), 8) as ReturnType<typeof benchV8>
    const { regions, hidden } = out.byWorkspace.default
    expect(regions['edge:right'].tabs).toEqual([panel('board'), panel('tasks')])
    expect(regions['float:settings'].tabs).toEqual([{ kind: 'file', key: '/a.ts' }])
    expect(regions['float:tasks'].tabs).toEqual([])
    expect(hidden.map((entry) => entry.ref)).toEqual([panel('board')])
    expect(migrateWorkbenchPersisted(out, 8)).toBe(out)
  })

  it.each([null, 'x', { byWorkspace: { default: null } }, { byWorkspace: { default: { memory: { tasks: null }, regions: { center: 3 } } } }])('坏档案不炸:%j', (bad) => {
    expect(() => migrateStagePersisted(bad, 13)).not.toThrow()
    expect(() => migrateWorkbenchPersisted(bad, 8)).not.toThrow()
  })
})
