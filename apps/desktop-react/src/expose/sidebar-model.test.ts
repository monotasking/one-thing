import { describe, expect, it } from 'vitest'
import type { SidebarCard, SidebarDir, SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'
import {
  PROJECT_LIGHT,
  chatSections,
  codingGroups,
  dirHeadOf,
  matchesQuery,
  orderDirs,
  projectLight,
  rowTimeLabel,
  sidebarModeOf,
  visibleNodes,
} from './sidebar-model'

/** 新会话列表的分组与排序(S4-b 笔 5;交接 U58,样例页)。全是纯函数。 */

const NOW = new Date(2026, 9, 24, 15, 40).getTime()
const at = (day: number, h = 12, mi = 0) => new Date(2026, 9, day, h, mi).getTime()

function card(id: string, patch: Partial<SidebarCard> = {}): SidebarCard {
  return {
    id,
    kind: 'chat',
    spaceId: 'default',
    title: id,
    workdir: null,
    parentId: null,
    ordinal: null,
    pinned: false,
    archived: false,
    channel: false,
    createdAt: at(1),
    updatedAt: at(24, 9),
    lastSeq: 1,
    ...patch,
  }
}

const coding = (id: string, dir: string, patch: Partial<SidebarCard> = {}) => card(id, { kind: 'coding', workdir: dir, ...patch })
const dir = (path: string, patch: Partial<SidebarDir> = {}): SidebarDir => ({ path, addedAt: null, activeAt: at(24), ...patch })
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id)
const NO_THREADS = new Map<string, ReadonlyMap<string, SidebarThreadRow>>()
const row = (id: string, status: SidebarThreadStatus): SidebarThreadRow => ({ id, ordinal: 1, title: id, status, reason: null, summary: null, since: null })

describe('sidebarModeOf —— 归哪种模式只看种类', () => {
  it('chat 进聊天;coding / project 进编程;带父项目的线程哪儿都不进', () => {
    expect(sidebarModeOf(card('a'))).toBe('chat')
    expect(sidebarModeOf(coding('b', '/w'))).toBe('coding')
    expect(sidebarModeOf(card('p', { kind: 'project', workdir: '/w' }))).toBe('coding')
    expect(sidebarModeOf(coding('t', '/w', { parentId: 'p' }))).toBeNull()
  })

  it('接 IM 的渠道会话是 chat 种,进聊天模式', () => {
    expect(sidebarModeOf(card('wx', { channel: true }))).toBe('chat')
  })
})

describe('chatSections —— 聊天按日期分节:置顶 / 今天 / 昨天 / 更早', () => {
  const cards = [
    card('today-early', { updatedAt: at(24, 9) }),
    card('today-late', { updatedAt: at(24, 15) }),
    card('yesterday', { updatedAt: at(23, 21) }),
    card('older', { updatedAt: at(10) }),
    card('pinned-old', { pinned: true, updatedAt: at(21) }),
    card('pinned-new', { pinned: true, updatedAt: at(24, 15, 15) }),
    coding('code', '/w'),
    card('project', { kind: 'project', workdir: '/w' }),
    coding('thread', '/w', { parentId: 'project' }),
    card('archived', { archived: true }),
    card('elsewhere', { spaceId: 'other' }),
  ]

  it('四节按这个次序,节里最近活动的在前;置顶的只进置顶节', () => {
    const sections = chatSections(cards, { spaceId: 'default', now: NOW, query: '' })
    expect(sections.map((s) => s.id)).toEqual(['pinned', 'today', 'yesterday', 'earlier'])
    expect(ids(sections[0].rows)).toEqual(['pinned-new', 'pinned-old'])
    expect(ids(sections[1].rows)).toEqual(['today-late', 'today-early'])
    expect(ids(sections[2].rows)).toEqual(['yesterday'])
    expect(ids(sections[3].rows)).toEqual(['older'])
  })

  it('编程会话、项目、线程、归档的、别的空间的都不进聊天模式', () => {
    const all = chatSections(cards, { spaceId: 'default', now: NOW, query: '' }).flatMap((s) => ids(s.rows))
    for (const id of ['code', 'project', 'thread', 'archived', 'elsewhere']) expect(all).not.toContain(id)
  })

  it('空节不出;筛选按标题(不分大小写)', () => {
    const sections = chatSections(cards, { spaceId: 'default', now: NOW, query: 'TODAY-' })
    expect(sections.map((s) => s.id)).toEqual(['today'])
    expect(chatSections(cards, { spaceId: 'default', now: NOW, query: 'zzz' })).toEqual([])
  })

  it('只此一层分组:节里的行都是会话,没有第二层', () => {
    const sections = chatSections(cards, { spaceId: 'default', now: NOW, query: '' })
    for (const section of sections) for (const row of section.rows) expect(row.card.kind).toBe('chat')
  })
})

describe('codingGroups —— 编程按工作目录分组', () => {
  const dirs = ['/w/alpha', '/w/beta', '/w/empty']
  const cards = [
    coding('a-old', '/w/alpha', { updatedAt: at(20) }),
    coding('a-new', '/w/alpha', { updatedAt: at(24, 15) }),
    coding('a-pinned', '/w/alpha', { pinned: true, updatedAt: at(5) }),
    card('proj', { kind: 'project', workdir: '/w/beta', updatedAt: at(10) }),
    coding('b-session', '/w/beta', { updatedAt: at(23) }),
    coding('thread-1', '/w/beta', { parentId: 'proj', updatedAt: at(24, 15, 30) }),
    coding('hidden', '/w/gone'),
    coding('archived', '/w/alpha', { archived: true }),
    card('chat'),
  ]

  it('一个目录一组,次序就是交进来的目录次序;没有行的目录照样成组', () => {
    const groups = codingGroups(cards, dirs, { spaceId: 'default', query: '', threads: NO_THREADS })
    expect(groups.map((g) => g.dir)).toEqual(['/w/alpha', '/w/beta', '/w/empty'])
    expect(groups[2].rows).toEqual([])
  })

  it('组里置顶的在最上,其余按最近活动排', () => {
    const groups = codingGroups(cards, dirs, { spaceId: 'default', query: '', threads: NO_THREADS })
    expect(ids(groups[0].rows)).toEqual(['a-pinned', 'a-new', 'a-old'])
  })

  it('项目是它目录组里的一行,活动算上它的线程;线程自己不进侧栏', () => {
    const groups = codingGroups(cards, dirs, { spaceId: 'default', query: '', threads: NO_THREADS })
    expect(ids(groups[1].rows)).toEqual(['proj', 'b-session'])
    expect(groups[1].rows[0].at).toBe(at(24, 15, 30))
    expect(groups.flatMap((g) => ids(g.rows))).not.toContain('thread-1')
  })

  it('工作目录不在清单里(移除隐藏的)的会话不出现;归档的不出现', () => {
    const all = codingGroups(cards, dirs, { spaceId: 'default', query: '', threads: NO_THREADS }).flatMap((g) => ids(g.rows))
    expect(all).not.toContain('hidden')
    expect(all).not.toContain('archived')
    expect(all).not.toContain('chat')
  })

  it('项目那一行按线程状态亮点,组也跟着亮', () => {
    const threads = new Map([['proj', new Map([['thread-1', row('thread-1', 'blocked')]])]])
    const groups = codingGroups(cards, dirs, { spaceId: 'default', query: '', threads })
    expect(groups[1].rows[0].light).toBe('attention')
    expect(groups[1].light).toBe('attention')
    expect(groups[0].light).toBeNull()
  })

  it('筛选:目录路径挑中就整组留着;否则只留标题挑中的行,空组不出', () => {
    const byDir = codingGroups(cards, dirs, { spaceId: 'default', query: 'alpha', threads: NO_THREADS })
    expect(byDir.map((g) => g.dir)).toEqual(['/w/alpha'])
    expect(byDir[0].rows).toHaveLength(3)
    const byTitle = codingGroups(cards, dirs, { spaceId: 'default', query: 'b-sess', threads: NO_THREADS })
    expect(byTitle.map((g) => g.dir)).toEqual(['/w/beta'])
    expect(ids(byTitle[0].rows)).toEqual(['b-session'])
  })
})

describe('projectLight —— 线程状态 → 项目那一行亮不亮', () => {
  it('等同意、卡住 = 要你处理;失败也亮(候选 B);要你处理压过失败', () => {
    expect(projectLight(['running', 'waiting-approval'])).toBe('attention')
    expect(projectLight(['blocked'])).toBe('attention')
    expect(projectLight(['completed', 'failed'])).toBe('failed')
    expect(projectLight(['failed', 'blocked'])).toBe('attention')
    expect(projectLight(['running', 'completed', 'idle'])).toBeNull()
    expect(projectLight(undefined)).toBeNull()
  })

  it('候选表一处:每种状态都在表上', () => {
    const statuses: SidebarThreadStatus[] = ['running', 'waiting-approval', 'blocked', 'completed', 'failed', 'idle']
    for (const status of statuses) expect(status in PROJECT_LIGHT).toBe(true)
  })
})

describe('orderDirs —— 组的先后不随活动跳', () => {
  it('记着的先后为准,哪怕后端按活动把别的排到前面', () => {
    const dirs = [dir('/b', { activeAt: at(24) }), dir('/a', { activeAt: at(1) })]
    expect(orderDirs(dirs, ['/a', '/b'], [])).toEqual(['/a', '/b'])
  })

  it('清单上新出现的接在最后;从清单上消失的不再记(再加回来是新加的)', () => {
    const dirs = [dir('/new', { addedAt: at(24) }), dir('/a'), dir('/b')]
    expect(orderDirs(dirs, ['/a', '/gone', '/b'], [])).toEqual(['/a', '/b', '/new'])
  })

  it('第一次见到这个空间:按进列表的时刻排(手动加的时刻与最早那条会话的建立时刻取早的)', () => {
    const dirs = [dir('/late', { addedAt: at(20) }), dir('/early'), dir('/mid')]
    const cards = [coding('e', '/early', { createdAt: at(2) }), coding('m', '/mid', { createdAt: at(10) })]
    expect(orderDirs(dirs, undefined, cards)).toEqual(['/early', '/mid', '/late'])
  })

  it('activity 档原样用后端的次序', () => {
    const dirs = [dir('/b'), dir('/a')]
    expect(orderDirs(dirs, ['/a', '/b'], [], 'activity')).toEqual(['/b', '/a'])
  })
})

describe('其余几只小函数', () => {
  it('rowTimeLabel:按日子分的节里昨天写时:分,不分节的地方写「昨天」', () => {
    expect(rowTimeLabel(at(23, 21, 12), NOW, true)).toEqual({ kind: 'clock', hh: '21', mm: '12' })
    expect(rowTimeLabel(at(23, 21, 12), NOW, false)).toEqual({ kind: 'yesterday' })
    expect(rowTimeLabel(at(24, 9, 5), NOW, false)).toEqual({ kind: 'clock', hh: '09', mm: '05' })
  })

  it('dirHeadOf:组头只写目录名(候选 A);B / C 两档也在表上', () => {
    expect(dirHeadOf('/Users/me/code/onething-auth')).toEqual({ name: 'onething-auth', parent: null })
    expect(dirHeadOf('/Users/me/code/onething-auth', 'parent').parent).toBe('/Users/me/code/')
    expect(dirHeadOf('/Users/me/code/onething-auth', 'tail2').name).toBe('code/onething-auth')
  })

  it('matchesQuery:空词不筛;不分大小写的子串', () => {
    expect(matchesQuery('Hello', '')).toBe(true)
    expect(matchesQuery('Hello', '  ')).toBe(true)
    expect(matchesQuery('Hello', 'ELL')).toBe(true)
    expect(matchesQuery(null, 'x')).toBe(false)
  })

  it('visibleNodes:收起的节只剩节头;空目录组有一行「在这里开始」', () => {
    const chat = chatSections([card('a', { updatedAt: at(24) }), card('b', { updatedAt: at(10) })], { spaceId: 'default', now: NOW, query: '' })
    expect(visibleNodes('chat', chat, [], { 'chat:earlier': true }).map((n) => n.id)).toEqual(['chat:today', 'a', 'chat:earlier'])
    const groups = codingGroups([], ['/empty'], { spaceId: 'default', query: '', threads: NO_THREADS })
    expect(visibleNodes('coding', [], groups, {}).map((n) => n.kind)).toEqual(['head', 'start'])
  })
})
