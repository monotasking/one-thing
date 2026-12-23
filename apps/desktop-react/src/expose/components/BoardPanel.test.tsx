import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarThreadRow } from '../../data/sessions-sidebar'

const holder = vi.hoisted(() => ({ backend: undefined as unknown, writes: undefined as unknown }))
vi.mock('../../data/project-threads', () => ({ projectThreads: () => holder.writes }))
vi.mock('../../data/sessions-sidebar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/sessions-sidebar')>()
  return { ...actual, sessionSidebar: () => holder.backend }
})

const { BoardPanel } = await import('./BoardPanel')
const { useExposeStore } = await import('../store')
const { startBoardAttention, stopBoardAttention } = await import('../board-attention')
const { sessionRefOf } = await import('../../content/session-ref')
const { useWorkbenchStore } = await import('../../workbench/store')
const { useTileDots } = await import('../../stage/tile-dots')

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

function fakeBackend(threads: SidebarThreadRow[] | null) {
  const store = createStore<SessionSidebarState>(() => ({
    phase: 'ready',
    complete: true,
    error: null,
    cards: new Map([
      ['proj', card('proj', { kind: 'project', title: '支付重构' })],
      ...(threads ?? []).map((row) => [row.id, card(row.id, { parentId: 'proj', ordinal: row.ordinal, title: row.title })] as const),
    ]),
    dirs: null,
    threads: threads ? new Map([['proj', new Map(threads.map((row) => [row.id, row]))]]) : new Map(),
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

const entered = vi.fn()
beforeEach(() => {
  entered.mockClear()
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().openRef(sessionRefOf('proj'))
  useExposeStore.setState({ currentSessionId: 'proj', enterSession: entered })
})
afterEach(() => {
  stopBoardAttention()
  holder.writes = undefined
  holder.backend = undefined
})

const THREADS = [
  thread('t1', { ordinal: 1, title: '写迁移', status: 'completed', summary: '迁移写完了。顺带补了测试', since: NOW - 3_600_000 }),
  thread('t2', { ordinal: 2, title: '接测试库', status: 'blocked', reason: '等你给测试库的密码', since: NOW - 17 * 60_000 }),
  thread('t3', { ordinal: 3, title: '改接口', status: 'running' }),
]

describe('看板', () => {
  it('按状态排(卡住在上、进行中、完成沉底),每行标题 / 状态字 + 细节', () => {
    holder.backend = fakeBackend(THREADS)
    render(<BoardPanel />)
    const board = screen.getByTestId('project-board')
    const ids = [...board.querySelectorAll('[data-testid^="project-board-row-"]')].map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual(['project-board-row-t2', 'project-board-row-t3', 'project-board-row-t1'])
    expect(screen.getByTestId('project-board-row-t2').textContent).not.toContain('T2')
    expect(screen.getByTestId('project-board-row-t2').textContent).toContain('接测试库')
    expect(screen.getByTestId('project-board-status-t2').textContent).toMatch(/^(受阻|Blocked)$/)
    expect(screen.getByTestId('project-board-detail-t2').textContent).toBe('等你给测试库的密码')
    expect(screen.getByTestId('project-board-row-t2').hasAttribute('data-attn')).toBe(true)
    expect(screen.getByTestId('project-board-status-t3').textContent).toMatch(/进行中|Running/)
    expect(screen.queryByTestId('project-board-detail-t3')).toBeNull()
    expect(screen.getByTestId('project-board-status-t1').textContent).toMatch(/^(已完成|Done)$/)
    expect(screen.getByTestId('project-board-detail-t1').textContent).toBe('迁移写完了。')
  })

  it('信号改了那一行:就地换字、换位,行是同一个 DOM 节点', () => {
    const backend = fakeBackend(THREADS)
    holder.backend = backend
    render(<BoardPanel />)
    const blocked = screen.getByTestId('project-board-row-t2')
    act(() => {
      backend.store.setState((st) => ({
        threads: new Map([['proj', new Map([...st.threads.get('proj')!].map(([id, row]) =>
          [id, id === 't2' ? { ...row, status: 'completed' as const, reason: null, summary: '拿到密码,接上了。' } : row]))]]),
      }))
    })
    expect(screen.getByTestId('project-board-row-t2')).toBe(blocked)
    expect(blocked.getAttribute('data-status')).toBe('completed')
    expect(blocked.hasAttribute('data-attn')).toBe(false)
    expect(screen.getByTestId('project-board-detail-t2').textContent).toBe('拿到密码,接上了。')
    const ids = [...screen.getByTestId('project-board').querySelectorAll('[data-testid^="project-board-row-"]')]
      .map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual(['project-board-row-t3', 'project-board-row-t1', 'project-board-row-t2'])
  })

  it('点一行进那个线程的会话;最上面那一行回到主聊天', () => {
    holder.backend = fakeBackend(THREADS)
    render(<BoardPanel />)
    expect(screen.getByTestId('project-board-owner').textContent).toBe('支付重构')
    fireEvent.click(screen.getByTestId('project-board-row-t3'))
    expect(entered).toHaveBeenLastCalledWith('t3')
    fireEvent.click(screen.getByTestId('project-board-owner'))
    expect(entered).toHaveBeenLastCalledWith('proj')
  })

  it('线程开在旁边:还是这一份看板,标出在看的那一行', () => {
    holder.backend = fakeBackend(THREADS)
    render(<BoardPanel />)
    const row = screen.getByTestId('project-board-row-t3')
    expect(screen.getByTestId('project-board-owner').getAttribute('aria-current')).toBe('true')
    act(() => {
      useWorkbenchStore.getState().openRef(sessionRefOf('t3'), { region: 'edge:right' })
      useExposeStore.setState({ currentSessionId: 't3' })
    })
    expect(screen.getByTestId('project-board-row-t3')).toBe(row)
    expect(row.getAttribute('aria-current')).toBe('true')
    expect(screen.getByTestId('project-board-owner').hasAttribute('aria-current')).toBe(false)
  })

  it('受阻的能标为完成,完成的能重新打开,别的没有这颗钮', async () => {
    const setStatus = vi.fn(async () => ({ ok: true as const }))
    holder.writes = { setStatus }
    holder.backend = fakeBackend(THREADS)
    render(<BoardPanel />)
    await act(async () => fireEvent.click(screen.getByTestId('project-board-done-t2')))
    expect(setStatus).toHaveBeenLastCalledWith('t2', 'completed')
    await act(async () => fireEvent.click(screen.getByTestId('project-board-reopen-t1')))
    expect(setStatus).toHaveBeenLastCalledWith('t1', 'reopened')
    expect(screen.queryByTestId('project-board-done-t3')).toBeNull()
    expect(entered).not.toHaveBeenCalled()
  })

  it('普通会话没有线程:写还没有,不说正在读', () => {
    holder.backend = fakeBackend(THREADS)
    useExposeStore.setState({ currentSessionId: 'other' })
    render(<BoardPanel />)
    expect(screen.getByTestId('project-board').textContent).toMatch(/还没有线程|No threads yet/)
  })

  it('Dock 那块瓦:在看的会话有线程要处理才亮点,换会话跟着变', () => {
    holder.backend = fakeBackend(THREADS)
    startBoardAttention()
    expect(useTileDots.getState().dots.board).toBe(true)
    act(() => useExposeStore.setState({ currentSessionId: 'other' }))
    expect(useTileDots.getState().dots.board).toBe(false)
    act(() => useExposeStore.setState({ currentSessionId: 't1' }))
    expect(useTileDots.getState().dots.board).toBe(true)
  })

  it('看板还没拉到写「正在读」,没有线程写一句提示', () => {
    holder.backend = fakeBackend(null)
    const { unmount } = render(<BoardPanel />)
    expect(screen.getByTestId('project-board').textContent).toMatch(/正在读看板|Loading the board/)
    unmount()
    holder.backend = fakeBackend([])
    render(<BoardPanel />)
    expect(screen.getByTestId('project-board').textContent).toMatch(/还没有线程|No threads yet/)
  })
})
