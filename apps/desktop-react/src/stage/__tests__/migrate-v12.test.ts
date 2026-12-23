import { describe, expect, it } from 'vitest'
import { STAGE_PERSIST_VERSION, emptyShelves, migrateStagePersisted } from '../transitions'

const oldArchive = () => {
  const shelves = emptyShelves()
  return {
    locale: 'zh',
    dockEdge: 'left',
    dockSize: 'lg',
    dockMagnify: true,
    hiddenItems: ['music'],
    shelfRail: 'hidden',
    defaultOpen: 'pinned',
    byWorkspace: {
      default: {
        memory: { files: { kind: 'float' }, sessions: { kind: 'edge', side: 'left', index: 0 } },
        floats: { files: { x: 10, y: 80, w: 500, h: 400 }, sessions: { x: 1, y: 60, w: 400, h: 300 } },
        floatOrder: ['sessions', 'files'],
        shelves: {
          ...shelves,
          left: { ...shelves.left, thickness: 300, collapsed: true },
          right: { ...shelves.right, thickness: 420 },
        },
      },
    },
  }
}

const migrate = (archive: unknown) => migrateStagePersisted(archive, 11) as Record<string, unknown>
const furnitureOf = (out: Record<string, unknown>) =>
  (out.byWorkspace as Record<string, Record<string, unknown>>).default

describe('v11 → v12:Dock 退役,会话列表独立成左栏', () => {
  it('Dock 时代的偏好一格不留,语言留着', () => {
    const out = migrate(oldArchive())
    for (const key of ['dockEdge', 'dockSize', 'dockMagnify', 'hiddenItems', 'shelfRail', 'defaultOpen']) {
      expect(key in out, key).toBe(false)
    }
    expect(out.locale).toBe('zh')
  })

  it('左架子原来装着会话列表:它的宽度与收起态搬给左栏,左架子回到出厂', () => {
    const out = migrate(oldArchive())
    expect(out.sidebar).toEqual({ width: 300, collapsed: true })
    const shelves = furnitureOf(out).shelves as Record<string, { thickness: number; collapsed: boolean }>
    expect(shelves.left).toEqual(emptyShelves().left)
    expect(shelves.right.thickness).toBe(420)
  })

  it('旧的打开位置清掉,改听新默认;浮窗的大小与位置留着', () => {
    const furniture = furnitureOf(migrate(oldArchive()))
    expect(furniture.memory).toEqual({})
    expect(furniture.floats).toEqual({ files: { x: 10, y: 80, w: 500, h: 400 } })
  })

  it('「会话总览」这个退役的面从浮窗次序里摘掉', () => {
    expect(furnitureOf(migrate(oldArchive())).floatOrder).toEqual(['files'])
  })

  it('没有左架子记录的档案给出厂左栏', () => {
    expect(migrate({ locale: 'en' }).sidebar).toEqual({ width: 256, collapsed: false })
  })

  it('已经是新版本的原样放行', () => {
    const current = { sidebar: { width: 256, collapsed: false } }
    expect(migrateStagePersisted(current, STAGE_PERSIST_VERSION)).toBe(current)
  })
})
