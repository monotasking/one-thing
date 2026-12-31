import { describe, expect, it } from 'vitest'
import type { SidebarCard, SidebarDir, SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'
import {
  PROJECT_LIGHT,
  PROJECTS_HEAD_ID,
  chatSections,
  codingGroups,
  codingRecentRows,
  RECENT_LIST_ID,
  RECENT_ROWS,
  rowCapOf,
  dirHeadOf,
  dirsByRecentUse,
  isHeadId,
  latestRowOf,
  matchesQuery,
  moreId,
  orderDirs,
  projectLight,
  projectRows,
  rowTimeLabel,
  SECTION_ROWS,
  sidebarModeOf,
  shownRows,
  visibleNodes,
  automationSection,
  withoutAutomationDirs,
  withoutAutomations,
  NO_AUTOMATION_SECTION,
  AUTOMATIONS_HEAD_ID,
  NEW_AUTOMATION_NODE_ID,
  type SidebarRow,
} from './sidebar-model'

/** 新会话列表的分组与排序(S4-b 笔 5;交接 U58 / U60,样例页方案一)。全是纯函数。 */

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
    /* 排序/分组读的是 `lastUserMessageAt`(2026-10-27 起)。夹具里它默认跟着
     * `updatedAt` 走 —— 用例改日期时只改 `updatedAt`,不必逐处补第二格。 */
    lastUserMessageAt: patch.updatedAt ?? at(24, 9),
    lastSeq: 1,
    ...patch,
  }
}

const coding = (id: string, dir: string, patch: Partial<SidebarCard> = {}) => card(id, { kind: 'coding', workdir: dir, ...patch })
const dir = (path: string, patch: Partial<SidebarDir> = {}): SidebarDir => ({ path, addedAt: null, activeAt: at(24), ...patch })
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id)
const NO_THREADS = new Map<string, ReadonlyMap<string, SidebarThreadRow>>()
const row = (id: string, status: SidebarThreadStatus): SidebarThreadRow => ({ id, ordinal: 1, title: id, status, doing: null, wants: null, reason: null, summary: null, since: null })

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

describe('codingGroups —— 编程按工作目录分组(组里只有普通编程会话)', () => {
  const dirs = ['/w/alpha', '/w/beta', '/w/empty', '/w/proj-only']
  const cards = [
    coding('a-old', '/w/alpha', { updatedAt: at(20) }),
    coding('a-new', '/w/alpha', { updatedAt: at(24, 15) }),
    coding('a-pinned', '/w/alpha', { pinned: true, updatedAt: at(5) }),
    card('proj', { kind: 'project', workdir: '/w/beta', updatedAt: at(10) }),
    card('proj-2', { kind: 'project', workdir: '/w/proj-only', updatedAt: at(9) }),
    coding('b-session', '/w/beta', { updatedAt: at(23) }),
    coding('thread-1', '/w/beta', { parentId: 'proj', updatedAt: at(24, 15, 30) }),
    coding('hidden', '/w/gone'),
    coding('archived', '/w/alpha', { archived: true }),
    card('chat'),
  ]

  it('一个目录一组,次序就是交进来的目录次序;没有会话的目录照样成组(只有项目的目录也是,组里空着)', () => {
    const groups = codingGroups(cards, dirs, { spaceId: 'default', query: '' })
    expect(groups.map((g) => g.dir)).toEqual(['/w/alpha', '/w/beta', '/w/empty', '/w/proj-only'])
    expect(groups[2].rows).toEqual([])
    expect(groups[3].rows).toEqual([])
  })

  it('组里置顶的在最上,其余按最近活动排', () => {
    const groups = codingGroups(cards, dirs, { spaceId: 'default', query: '' })
    expect(ids(groups[0].rows)).toEqual(['a-pinned', 'a-new', 'a-old'])
  })

  it('线程要处理的编程会话亮点', () => {
    const groups = codingGroups(cards, dirs, { spaceId: 'default', query: '', lights: new Map([['b-session', 'attention']]) })
    expect(groups[1].rows.map((row) => row.light)).toEqual(['attention'])
    expect(groups[0].rows.every((row) => row.light === null)).toBe(true)
  })

  it('项目不进任何目录组(U60);线程也不进', () => {
    const all = codingGroups(cards, dirs, { spaceId: 'default', query: '' }).flatMap((g) => ids(g.rows))
    expect(all).not.toContain('proj')
    expect(all).not.toContain('proj-2')
    expect(all).not.toContain('thread-1')
    expect(ids(codingGroups(cards, dirs, { spaceId: 'default', query: '' })[1].rows)).toEqual(['b-session'])
  })

  it('工作目录不在清单里(移除隐藏的)的会话不出现;归档的不出现', () => {
    const all = codingGroups(cards, dirs, { spaceId: 'default', query: '' }).flatMap((g) => ids(g.rows))
    expect(all).not.toContain('hidden')
    expect(all).not.toContain('archived')
    expect(all).not.toContain('chat')
  })

  it('筛选:目录路径挑中就整组留着;否则只留标题挑中的行,空组不出', () => {
    const byDir = codingGroups(cards, dirs, { spaceId: 'default', query: 'alpha' })
    expect(byDir.map((g) => g.dir)).toEqual(['/w/alpha'])
    expect(byDir[0].rows).toHaveLength(3)
    const byTitle = codingGroups(cards, dirs, { spaceId: 'default', query: 'b-sess' })
    expect(byTitle.map((g) => g.dir)).toEqual(['/w/beta'])
    expect(ids(byTitle[0].rows)).toEqual(['b-session'])
  })
})

describe('projectRows —— 编程模式最上面那一节「项目」', () => {
  const cards = [
    card('p-old', { kind: 'project', workdir: '/w/beta', updatedAt: at(10) }),
    card('p-new', { kind: 'project', workdir: '/w/unlisted', updatedAt: at(20) }),
    card('p-pinned', { kind: 'project', workdir: '/w/beta', pinned: true, updatedAt: at(2) }),
    card('p-archived', { kind: 'project', workdir: '/w/beta', archived: true }),
    card('p-other-space', { kind: 'project', workdir: '/w/beta', spaceId: 'work' }),
    coding('t-1', '/w/beta', { parentId: 'p-old', updatedAt: at(24, 15, 30) }),
    coding('plain', '/w/beta'),
    card('chat'),
  ]

  it('一个项目一行(工作目录在不在清单上都列);置顶在上,其余按最近活动,活动算上线程', () => {
    const rows = projectRows(cards, { spaceId: 'default', query: '', threads: NO_THREADS })
    expect(ids(rows)).toEqual(['p-pinned', 'p-old', 'p-new'])
    expect(rows[1].at).toBe(at(24, 15, 30))
  })

  it('归档的、别的空间的、普通编程会话、线程、聊天都不在这一节', () => {
    const rows = ids(projectRows(cards, { spaceId: 'default', query: '', threads: NO_THREADS }))
    for (const id of ['p-archived', 'p-other-space', 't-1', 'plain', 'chat']) expect(rows).not.toContain(id)
  })

  it('按线程状态亮点', () => {
    const threads = new Map([['p-old', new Map([['t-1', row('t-1', 'blocked')]])]])
    const rows = projectRows(cards, { spaceId: 'default', query: '', threads })
    expect(rows.find((r) => r.id === 'p-old')?.light).toBe('attention')
    expect(rows.find((r) => r.id === 'p-new')?.light).toBeNull()
  })

  it('筛选按标题', () => {
    expect(ids(projectRows(cards, { spaceId: 'default', query: 'p-n', threads: NO_THREADS }))).toEqual(['p-new'])
  })
})

describe('latestRowOf —— 目录组里最近的一条会话', () => {
  it('按最近活动挑,不取第一行,因为置顶的排在最前面', () => {
    const pinned = { id: 'p', card: card('p', { pinned: true }), at: at(20), light: null }
    const fresh = { id: 'f', card: card('f'), at: at(24, 15), light: null }
    const older = { id: 'o', card: card('o'), at: at(23), light: null }
    expect(latestRowOf([pinned, fresh, older])?.id).toBe('f')
  })

  it('空目录组答 null', () => {
    expect(latestRowOf([])).toBeNull()
  })
})

describe('dirsByRecentUse —— 「新会话」菜单里目录按最近用过排', () => {
  it('目录里最近一条普通编程会话的活动在前;没有会话的按它的活动 / 加进来的时刻;同刻按路径', () => {
    const dirs = [dir('/a', { activeAt: at(1) }), dir('/b', { activeAt: at(1) }), dir('/c', { addedAt: at(22), activeAt: 0 })]
    const cards = [coding('x', '/a', { updatedAt: at(24) }), coding('y', '/b', { updatedAt: at(3) }), card('p', { kind: 'project', workdir: '/b', updatedAt: at(24, 20) })]
    expect(dirsByRecentUse(dirs, cards)).toEqual(['/a', '/c', '/b'])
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

describe('分屏的合并项 —— 两条会话并成一格时列表只出一行', () => {
  const PAIR_ID = 'pair:session:a|session:b'
  const pair = { refId: PAIR_ID, ids: ['a', 'b'] as const }
  const pairs = new Map([
    ['a', pair],
    ['b', pair],
  ])

  it('聊天模式:两张卡片折成一行,左格当主卡片;没并的那条照常单列', () => {
    const cards = [card('a', { title: '会话甲', updatedAt: at(24, 15) }), card('b', { title: '会话乙', updatedAt: at(24, 14) }), card('c', { title: '会话丙' })]
    const rows = chatSections(cards, { spaceId: 'default', now: NOW, query: '', pairs }).flatMap((section) => section.rows)
    expect(rows.map((row) => row.id)).toEqual([PAIR_ID, 'c'])
    expect(rows[0].card.id).toBe('a')
    expect(rows[0].pair?.other.id).toBe('b')
  })

  it('筛选:两边任一标题命中,这一行都留着(不能因为左格没中就把右格藏掉)', () => {
    const cards = [card('a', { title: '会话甲' }), card('b', { title: '特别的乙' })]
    const rows = chatSections(cards, { spaceId: 'default', now: NOW, query: '特别', pairs }).flatMap((section) => section.rows)
    expect(rows.map((row) => row.id)).toEqual([PAIR_ID])
  })

  it('编程模式:同一个目录的两条并一行;跨目录的不折(否则会凭空换组)', () => {
    const same = new Map([
      ['x', { refId: 'pair:session:x|session:y', ids: ['x', 'y'] as const }],
      ['y', { refId: 'pair:session:x|session:y', ids: ['x', 'y'] as const }],
    ])
    const cross = new Map([
      ['m', { refId: 'pair:session:m|session:n', ids: ['m', 'n'] as const }],
      ['n', { refId: 'pair:session:m|session:n', ids: ['m', 'n'] as const }],
    ])
    const groups = codingGroups(
      [coding('x', '/w/alpha', { updatedAt: at(24, 15) }), coding('y', '/w/alpha', { updatedAt: at(24, 14) }), coding('m', '/w/alpha'), coding('n', '/w/beta')],
      ['/w/alpha', '/w/beta'],
      { spaceId: 'default', query: '', pairs: new Map<string, { refId: string; ids: readonly [string, string] }>([...same, ...cross]) },
    )
    const alpha = groups.find((group) => group.dir === '/w/alpha')!
    expect(alpha.rows.map((row) => row.id)).toEqual(['pair:session:x|session:y', 'm'])
    expect(groups.find((group) => group.dir === '/w/beta')!.rows.map((row) => row.id)).toEqual(['n'])
  })

  it('收起的一节里:当前会话是右格、或者是右格在跑,这一行都摊着', () => {
    const row: SidebarRow = {
      id: PAIR_ID,
      card: card('a'),
      at: NOW,
      light: null,
      pair: { refId: PAIR_ID, other: card('b') },
    }
    expect(shownRows([row], true, { cap: SECTION_ROWS, kept: new Set(), selected: 'b' })).toEqual([row])
    expect(shownRows([row], true, { cap: SECTION_ROWS, kept: new Set(['b']) })).toEqual([row])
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

  it('visibleNodes:收起的节只剩节头(默认一条都不摊);编程模式项目那一节在最上,空目录组只有组头', () => {
    const chat = chatSections([card('a', { updatedAt: at(24) }), card('b', { updatedAt: at(10) })], { spaceId: 'default', now: NOW, query: '' })
    expect(visibleNodes('chat', chat, [], [], NO_AUTOMATION_SECTION, { 'chat:earlier': true }).map((n) => n.id)).toEqual(['chat:today', 'a', 'chat:earlier'])
    const projects = projectRows([card('p', { kind: 'project', workdir: '/w' })], { spaceId: 'default', query: '', threads: NO_THREADS })
    const groups = codingGroups([coding('s', '/w')], ['/w', '/empty'], { spaceId: 'default', query: '' })
    expect(visibleNodes('coding', [], projects, groups, NO_AUTOMATION_SECTION, {}).map((n) => n.id)).toEqual([PROJECTS_HEAD_ID, 'p', 'dir:/w', 's', 'dir:/empty'])
    expect(visibleNodes('coding', [], projects, groups, NO_AUTOMATION_SECTION, { [PROJECTS_HEAD_ID]: true }).map((n) => n.id)).toEqual([PROJECTS_HEAD_ID, 'dir:/w', 's', 'dir:/empty'])
    expect(visibleNodes('coding', [], [], groups, NO_AUTOMATION_SECTION, {}).map((n) => n.id)[0]).toBe('dir:/w')
  })

  it('visibleNodes:收起的节摊粘住的那几条;展开被截断时多一行「显示更多」(2026-11-14)', () => {
    const cards = Array.from({ length: 10 }, (_, i) => card(`s${i}`, { updatedAt: at(24) - i * 1000 }))
    const chat = chatSections(cards, { spaceId: 'default', now: NOW, query: '' })
    expect(chat[0]?.rows.length).toBe(10)
    // 展开:先摊 8 行 + 一行「显示更多」。
    expect(visibleNodes('chat', chat, [], [], NO_AUTOMATION_SECTION, {}).map((n) => n.id)).toEqual([
      'chat:today',
      's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7',
      moreId('chat:today'),
    ])
    // 收起:只摊 store 粘住的那几条(默认一条不摊)。
    const kept = new Set(['s9'])
    expect(visibleNodes('chat', chat, [], [], NO_AUTOMATION_SECTION, { 'chat:today': true }, (head) => ({ cap: SECTION_ROWS, kept: head === 'chat:today' ? kept : new Set() })).map((n) => n.id)).toEqual([
      'chat:today',
      's9',
    ])
    // 「显示更多」点过一次:摊 16 行 → 10 行全摊出来,不再有那一行。
    expect(visibleNodes('chat', chat, [], [], NO_AUTOMATION_SECTION, {}, (head) => ({ cap: SECTION_ROWS * 2, kept: head === 'chat:today' ? kept : new Set() })).map((n) => n.id)).not.toContain(moreId('chat:today'))
  })

  it('shownRows:展开摊前 cap 行;收起只摊 kept,别的都收着', () => {
    const rowAt = (id: string, at: number) =>
      ({ id, card: card(id, { updatedAt: at, lastUserMessageAt: at }), at, light: null }) as unknown as SidebarRow
    const rows = [rowAt('a', 40), rowAt('b', 30), rowAt('c', 20), rowAt('d', 10)]

    expect(shownRows(rows, false)).toEqual(rows)
    expect(shownRows(rows, false, { cap: 2, kept: new Set() })).toEqual(rows.slice(0, 2))
    expect(shownRows(rows, true)).toEqual([])
    expect(shownRows(rows, true, { cap: 2, kept: new Set(['c', 'a']) })).toEqual([rows[0], rows[2]])
    // 粘着的 id 已经不在这一节里(被删了 / 被归档了):丢掉,不画空行。
    expect(shownRows(rows, true, { cap: 2, kept: new Set(['gone']) })).toEqual([])
    // 聊天区打开的那条:收起也摊着,而且跟着选中走(不粘)。
    expect(shownRows(rows, true, { cap: 2, kept: new Set(), selected: 'd' })).toEqual([rows[3]])
    expect(shownRows(rows, true, { cap: 2, kept: new Set(['a']), selected: 'd' })).toEqual([rows[0], rows[3]])
    expect(shownRows(rows, true, { cap: 2, kept: new Set(), selected: '不在这一节' })).toEqual([])
  })

  it('isHeadId:三种节头认得出,会话 id 不算', () => {
    expect(isHeadId('chat:today')).toBe(true)
    expect(isHeadId('dir:/w')).toBe(true)
    expect(isHeadId(PROJECTS_HEAD_ID)).toBe(true)
    expect(isHeadId('6f2c-session')).toBe(false)
  })
})

describe('自动化一节', () => {
  const cards = new Map([card('a'), card('b', { title: '周报' }), coding('c', '/w'), card('other', { spaceId: 'x' })].map((one) => [one.id, one]))
  const due = (sessionId: string, nextAt: number | null) => ({ sessionId, nextAt })
  const here = { spaceId: 'default', query: '' }

  it('按下次时间排,不会再到点的排最后;别的工作区、已经没了的会话不出', () => {
    const section = automationSection(cards, [due('a', null), due('b', 20), due('c', 10), due('other', 1), due('gone', 1)], here)
    expect(section.kind === 'rows' && ids(section.rows)).toEqual(['c', 'b', 'a'])
  })

  it('一条都没有时给「新建自动化」;在搜就不出这一节', () => {
    expect(automationSection(cards, [], here)).toEqual({ kind: 'empty' })
    expect(automationSection(cards, [], { ...here, query: '报' })).toEqual(NO_AUTOMATION_SECTION)
    const hit = automationSection(cards, [due('a', 1), due('b', 2)], { ...here, query: '报' })
    expect(hit.kind === 'rows' && ids(hit.rows)).toEqual(['b'])
    expect(automationSection(cards, [due('a', 1)], { ...here, query: '报' })).toEqual(NO_AUTOMATION_SECTION)
  })

  it('进了这一节的会话不在别的节里再出现一次;没有自动化时原样还回去', () => {
    expect([...withoutAutomations(cards, [due('a', 1)]).keys()]).toEqual(['b', 'c', 'other'])
    expect(withoutAutomations(cards, [])).toBe(cards)
  })

  it('只有自动化在用的目录不单独成组;手动加过的、还有别的会话在用的照旧', () => {
    const dir = (path: string, addedAt: number | null = null) => ({ path, addedAt, activeAt: 1 })
    const used = new Map([
      ['a', card('a', { kind: 'coding', workdir: '/own' })],
      ['b', card('b', { kind: 'coding', workdir: '/kept' })],
      ['c', card('c', { kind: 'coding', workdir: '/shared' })],
      ['d', card('d', { kind: 'coding', workdir: '/shared' })],
    ])
    const dirs = [dir('/own'), dir('/kept', 5), dir('/shared'), dir('/other')]
    expect(withoutAutomationDirs(dirs, used, ['a', 'b', 'c'].map((id) => due(id, 1))).map((one) => one.path)).toEqual(['/kept', '/shared', '/other'])
  })

  it('两种模式都在最上面;空的时候那一行键盘走得到,收起就没有', () => {
    const rows = automationSection(cards, [due('a', 1)], here)
    for (const mode of ['chat', 'coding'] as const) {
      expect(visibleNodes(mode, [], [], [], rows, {}).map((n) => n.id)).toEqual([AUTOMATIONS_HEAD_ID, 'a'])
      expect(visibleNodes(mode, [], [], [], { kind: 'empty' }, {}).map((n) => n.id)).toEqual([AUTOMATIONS_HEAD_ID, NEW_AUTOMATION_NODE_ID])
      expect(visibleNodes(mode, [], [], [], { kind: 'empty' }, { [AUTOMATIONS_HEAD_ID]: true }).map((n) => n.id)).toEqual([AUTOMATIONS_HEAD_ID])
    }
    expect(isHeadId(AUTOMATIONS_HEAD_ID)).toBe(true)
  })
})

describe('codingRecentRows —— 编程列表按活动时间排成一列', () => {
  const options = { spaceId: 'default', query: '', threads: NO_THREADS }

  it('不同目录的会话与项目混在一起,新的在前,置顶在最前', () => {
    const cards = [
      coding('old', '/a', { updatedAt: at(20) }),
      coding('noon', '/b', { updatedAt: at(24, 12) }),
      card('project', { kind: 'project', workdir: '/a', updatedAt: at(24, 10) }),
      coding('morning', '/a', { updatedAt: at(24, 8) }),
      coding('pin', '/a', { updatedAt: at(2), pinned: true }),
    ]
    expect(ids(codingRecentRows(cards, ['/a', '/b'], options))).toEqual(['pin', 'noon', 'project', 'morning', 'old'])
  })

  it('AI 回复推高 updatedAt 不改次序,只认用户最后发消息的时刻', () => {
    const cards = [
      coding('replying', '/a', { updatedAt: at(24, 15), lastUserMessageAt: at(24, 9) }),
      coding('asked', '/b', { updatedAt: at(24, 10), lastUserMessageAt: at(24, 10) }),
    ]
    expect(ids(codingRecentRows(cards, ['/a', '/b'], options))).toEqual(['asked', 'replying'])
  })

  it('聊天、线程、归档、别的空间、移出列表的目录都不出现', () => {
    const cards = [
      card('chat'),
      coding('thread', '/a', { parentId: 'project' }),
      coding('archived', '/a', { archived: true }),
      coding('elsewhere', '/a', { spaceId: 'other' }),
      coding('hidden', '/hidden'),
      coding('kept', '/a'),
    ]
    expect(ids(codingRecentRows(cards, ['/a'], options))).toEqual(['kept'])
  })

  it('搜索按标题或目录挑', () => {
    const cards = [coding('login', '/alpha'), coding('other', '/beta')]
    expect(ids(codingRecentRows(cards, ['/alpha', '/beta'], { ...options, query: 'LOGIN' }))).toEqual(['login'])
    expect(ids(codingRecentRows(cards, ['/alpha', '/beta'], { ...options, query: 'beta' }))).toEqual(['other'])
  })

  it('不同目录的两条并排时折成一行', () => {
    const pair = { refId: 'pair', ids: ['x', 'y'] as const }
    const cards = [coding('x', '/a', { updatedAt: at(20) }), coding('y', '/b', { updatedAt: at(24) })]
    const pairs = new Map([['x', pair], ['y', pair]])
    expect(ids(codingRecentRows(cards, ['/a', '/b'], { ...options, pairs }))).toEqual(['pair'])
  })

  it('键盘走的节点没有节头;超过一批时最后一行是「显示更多」', () => {
    const recent = codingRecentRows(Array.from({ length: RECENT_ROWS + 1 }, (_, i) => coding(`s${i}`, '/a')), ['/a'], options)
    const nodes = visibleNodes('coding', [], [], [], NO_AUTOMATION_SECTION, {}, (head) => ({ cap: rowCapOf(head, 0), kept: new Set() }), recent)
    expect(nodes).toHaveLength(RECENT_ROWS + 1)
    expect(nodes.some((node) => node.kind === 'head')).toBe(false)
    expect(nodes.at(-1)).toMatchObject({ kind: 'more', id: moreId(RECENT_LIST_ID) })
    expect(rowCapOf(RECENT_LIST_ID, 1)).toBe(RECENT_ROWS * 2)
    expect(rowCapOf('chat:today', 0)).toBe(SECTION_ROWS)
  })
})
