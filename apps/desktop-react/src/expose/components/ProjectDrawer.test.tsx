import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { LAND_MS } from '../../components/motion'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarThreadRow } from '../../data/sessions-sidebar'

/**
 * 项目抽屉(10-25 方案一 · 侧抽屉)在 jsdom 里能钉的那几件:没记过的项目开着停在看板;✕ 收起(整格 inert,身子
 * 等收的动画放完才卸);点看板一行翻到那个线程(头、那条线程自己的聊天流、状态块、回复框);「标为完成」「重新打开」
 * 经数据层写;回复框 ↵ 发进线程那条会话(输入法组字中不发);Esc 两段;顶带右端的开关与它右上角那颗点;线程不在了
 * 回到看板。几何(挤 / 盖)、动画、axe 与真后端的往返在真机门 `gate:next-sessions` ⑫。
 */

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
const send = vi.hoisted(() => vi.fn(() => true))
const setStatus = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })))
vi.mock('../../data/sessions-sidebar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/sessions-sidebar')>()
  return { ...actual, sessionSidebar: () => holder.backend }
})
vi.mock('../../data/project-threads', () => ({ projectThreads: () => ({ setStatus }) }))
vi.mock('../../data/chat-source', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/chat-source')>()
  return { ...actual, sendChatMessage: send }
})
// 线程页中间那片聊天流:真机门里是真的 `ChatStream`;这里只认「画的是哪条会话」。
vi.mock('../../content/ChatStream', () => ({
  ChatStream: ({ sessionId }: { sessionId: string }) => <div data-testid="thread-stream-stub">{sessionId}</div>,
}))

const { ProjectDrawer, ProjectDrawerToggle } = await import('./ProjectDrawer')
const { escapeProjectDrawer, useProjectDrawerStore } = await import('../project-drawer')

const NOW = Date.now()
function card(id: string, patch: Partial<SidebarCard> = {}): SidebarCard {
  return {
    id, kind: 'coding', spaceId: 'default', title: id, workdir: '/w/beta', parentId: null, ordinal: null, pinned: false,
    archived: false, channel: false, createdAt: NOW - 1000, updatedAt: NOW - 1000, lastSeq: 1, ...patch,
  }
}
function thread(id: string, patch: Partial<SidebarThreadRow> = {}): SidebarThreadRow {
  return { id, ordinal: 1, title: id, status: 'idle', doing: null, wants: null, reason: null, summary: null, since: null, ...patch }
}

function fakeBackend(threads: SidebarThreadRow[]) {
  const store = createStore<SessionSidebarState>(() => ({
    phase: 'ready',
    complete: true,
    error: null,
    cards: new Map([
      ['proj', card('proj', { kind: 'project', title: '支付重构' })],
      ...threads.map((row) => [row.id, card(row.id, { parentId: 'proj', ordinal: row.ordinal, title: row.title })] as const),
    ]),
    dirs: null,
    threads: new Map([['proj', new Map(threads.map((row) => [row.id, row]))]]),
  }))
  const ok = vi.fn(async () => ({ ok: true as const }))
  return {
    store,
    start: vi.fn(),
    watchSpace: vi.fn(),
    refreshDirs: vi.fn(),
    dispose: vi.fn(),
    rename: ok,
    setPinned: ok,
    setArchived: ok,
    remove: ok,
    setWorkdir: ok,
    addDir: ok,
    removeDir: ok,
  } satisfies SessionSidebarBackend
}

const THREADS = [
  thread('t1', { ordinal: 1, title: '写迁移', status: 'completed', summary: '迁移写完了。顺带补了测试', since: NOW - 3_600_000 }),
  thread('t2', { ordinal: 2, title: '接测试库', status: 'blocked', reason: '等你给测试库的密码', since: NOW - 17 * 60_000 }),
  thread('t3', { ordinal: 3, title: '改接口', status: 'running' }),
]

const drawerEl = () => screen.getByTestId('project-drawer')

beforeEach(() => {
  useProjectDrawerStore.setState({ bySession: {} })
  send.mockClear()
  setStatus.mockClear()
})
afterEach(() => {
  holder.backend = undefined
  vi.useRealTimers()
})

describe('抽屉的开与收', () => {
  it('没记过的项目:开着、停在看板;✕ 收起之后整格 inert、零宽(样式里),身子等收的动画放完才卸', () => {
    vi.useFakeTimers()
    holder.backend = fakeBackend(THREADS)
    render(<ProjectDrawer sessionId="proj" />)
    expect(drawerEl().hasAttribute('data-open')).toBe(true)
    expect(drawerEl().hasAttribute('inert')).toBe(false)
    expect(screen.getByTestId('project-board')).toBeTruthy()
    fireEvent.click(screen.getByTestId('project-drawer-close'))
    expect(drawerEl().hasAttribute('data-open')).toBe(false)
    expect(drawerEl().hasAttribute('inert')).toBe(true)
    // 收的那一段里身子还在(内容跟着外壳一起收,不是先没了再收)。
    expect(screen.queryByTestId('project-board')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(LAND_MS + 1)
    })
    expect(screen.queryByTestId('project-board')).toBeNull()
    // 外壳一直在:它是那一格 0 宽的地方,不是挂卸的东西。
    expect(drawerEl()).toBeTruthy()
  })

  it('开关:开着时 aria-pressed、点了收起;收着时点了开回来', () => {
    holder.backend = fakeBackend(THREADS)
    render(<ProjectDrawerToggle sessionId="proj" />)
    const toggle = screen.getByTestId('project-drawer-toggle')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle)
    expect(useProjectDrawerStore.getState().bySession.proj?.open).toBe(false)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle)
    expect(useProjectDrawerStore.getState().bySession.proj?.open).toBe(true)
  })

  it('开关右上角那颗点:有线程要你处理(卡住 / 等同意)亮暖黄、只有失败时红、都没有不亮', () => {
    const backend = fakeBackend(THREADS)
    holder.backend = backend
    render(<ProjectDrawerToggle sessionId="proj" />)
    expect(screen.getByTestId('project-drawer-toggle-dot').getAttribute('data-light')).toBe('attention')
    act(() => {
      backend.store.setState({ threads: new Map([['proj', new Map([['t9', thread('t9', { status: 'failed', reason: '断网' })]])]]) })
    })
    expect(screen.getByTestId('project-drawer-toggle-dot').getAttribute('data-light')).toBe('failed')
    act(() => {
      backend.store.setState({ threads: new Map([['proj', new Map([['t9', thread('t9', { status: 'idle' })]])]]) })
    })
    expect(screen.queryByTestId('project-drawer-toggle-dot')).toBeNull()
  })
})

describe('就地看线程', () => {
  it('点看板一行:翻到那个线程 —— 头「‹ T2 接测试库 ×」、那条线程自己的聊天流、卡住的状态块、回复框', () => {
    holder.backend = fakeBackend(THREADS)
    render(<ProjectDrawer sessionId="proj" />)
    fireEvent.click(screen.getByTestId('project-board-row-t2'))
    const page = screen.getByTestId('project-drawer-thread')
    expect(page.getAttribute('data-thread-id')).toBe('t2')
    expect(page.textContent).toContain('T2')
    expect(screen.getByTestId('project-drawer-thread-title').textContent).toBe('接测试库')
    expect(screen.getByTestId('thread-stream-stub').textContent).toBe('t2')
    const state = screen.getByTestId('project-drawer-state')
    expect(state.getAttribute('data-status')).toBe('blocked')
    expect(screen.getByTestId('project-drawer-state-body').textContent).toBe('等你给测试库的密码')
    expect(screen.getByTestId('project-drawer-reply-focus')).toBeTruthy()
    expect(screen.getByTestId('project-drawer-done')).toBeTruthy()
    // 看板那一页在线程页底下不可交互。
    expect(screen.getByTestId('project-board').closest('[data-drawer-page]')?.hasAttribute('inert')).toBe(true)
  })

  it('「标为完成」「重新打开」经数据层写(状态由后端的信号说了算,这里不改)', async () => {
    holder.backend = fakeBackend(THREADS)
    render(<ProjectDrawer sessionId="proj" />)
    fireEvent.click(screen.getByTestId('project-board-row-t2'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('project-drawer-done'))
    })
    expect(setStatus).toHaveBeenCalledWith('t2', 'completed')
    act(() => {
      useProjectDrawerStore.getState().showThread('proj', 't1')
    })
    expect(screen.getByTestId('project-drawer-state').getAttribute('data-status')).toBe('completed')
    expect(screen.getByTestId('project-drawer-state-body').textContent).toBe('迁移写完了。顺带补了测试')
    await act(async () => {
      fireEvent.click(screen.getByTestId('project-drawer-reopen'))
    })
    expect(setStatus).toHaveBeenCalledWith('t1', 'reopened')
  })

  it('进行中 / 等同意没有状态块(等同意那一块就是流里那张权限卡)', () => {
    holder.backend = fakeBackend([...THREADS, thread('t4', { ordinal: 4, title: '装依赖', status: 'waiting-approval' })])
    render(<ProjectDrawer sessionId="proj" />)
    act(() => useProjectDrawerStore.getState().showThread('proj', 't3'))
    expect(screen.queryByTestId('project-drawer-state')).toBeNull()
    act(() => useProjectDrawerStore.getState().showThread('proj', 't4'))
    expect(screen.queryByTestId('project-drawer-state')).toBeNull()
  })

  it('回复框:↵ 发进线程那条会话、发出去就清空;输入法组字中的 ↵ 不发', () => {
    holder.backend = fakeBackend(THREADS)
    render(<ProjectDrawer sessionId="proj" />)
    act(() => useProjectDrawerStore.getState().showThread('proj', 't2'))
    const input = screen.getByTestId('project-drawer-reply').querySelector('input')!
    expect(input.getAttribute('placeholder')).toMatch(/回复 T2…|Reply to T2…/)
    fireEvent.change(input, { target: { value: 'mima' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(send).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '  密码是 hunter2  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('密码是 hunter2', 0, 't2')
    expect(input.value).toBe('')
  })

  it('Esc 两段:线程页 → 看板 → 收起', () => {
    holder.backend = fakeBackend(THREADS)
    render(<ProjectDrawer sessionId="proj" />)
    act(() => useProjectDrawerStore.getState().showThread('proj', 't2'))
    expect(screen.getByTestId('project-drawer-thread').hasAttribute('inert')).toBe(false)
    act(() => {
      escapeProjectDrawer('proj')
    })
    expect(screen.getByTestId('project-board').closest('[data-drawer-page]')?.hasAttribute('inert')).toBe(false)
    act(() => {
      escapeProjectDrawer('proj')
    })
    expect(drawerEl().hasAttribute('data-open')).toBe(false)
  })

  it('翻到的线程不在了(被删了):画看板那一页', () => {
    holder.backend = fakeBackend(THREADS)
    act(() => useProjectDrawerStore.getState().showThread('proj', 'gone'))
    render(<ProjectDrawer sessionId="proj" />)
    expect(screen.queryByTestId('project-drawer-thread')).toBeNull()
    expect(screen.getByTestId('project-board').closest('[data-drawer-page]')?.hasAttribute('inert')).toBe(false)
  })
})
