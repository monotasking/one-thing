import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarThreadRow } from '../../data/sessions-sidebar'

/**
 * 项目视图的零件(S4-b 笔 5b 立,10-25 方案一搬进抽屉)在 jsdom 里能钉的那几件:看板那一页按状态排、每行两行字
 * (短号 + 标题 / 状态字 + 原因);信号改了那一行就地换字(同一个 DOM 节点);点一行交给抽屉翻页(不再进线程那一格叶);
 * 数据层没起就叫它起。抽屉本身在 `ProjectDrawer.test.tsx`,几何、axe 与真后端的往返在真机门 `gate:next-sessions` ⑫。
 */

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../data/sessions-sidebar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/sessions-sidebar')>()
  return { ...actual, sessionSidebar: () => holder.backend }
})

const { BoardList, useHasThreadBoard } = await import('./ProjectView')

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

afterEach(() => {
  holder.backend = undefined
})

const THREADS = [
  thread('t1', { ordinal: 1, title: '写迁移', status: 'completed', summary: '迁移写完了。顺带补了测试', since: NOW - 3_600_000 }),
  thread('t2', { ordinal: 2, title: '接测试库', status: 'blocked', reason: '等你给测试库的密码', since: NOW - 17 * 60_000 }),
  thread('t3', { ordinal: 3, title: '改接口', status: 'running' }),
]

describe('BoardList(看板那一页的身子)', () => {
  it('按状态排(卡住在上、进行中、完成沉底),每行短号 + 标题 / 状态字 + 细节', () => {
    holder.backend = fakeBackend(THREADS)
    render(<BoardList projectId="proj" onOpen={() => {}} />)
    const board = screen.getByTestId('project-board')
    const ids = [...board.querySelectorAll('[data-testid^="project-board-row-"]')].map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual(['project-board-row-t2', 'project-board-row-t3', 'project-board-row-t1'])
    expect(screen.getByTestId('project-board-row-t2').textContent).toContain('T2')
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
    render(<BoardList projectId="proj" onOpen={() => {}} />)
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

  it('点一行交给抽屉翻到那个线程(不再进线程那一格叶)', () => {
    holder.backend = fakeBackend(THREADS)
    const onOpen = vi.fn()
    render(<BoardList projectId="proj" onOpen={onOpen} />)
    fireEvent.click(screen.getByTestId('project-board-row-t3'))
    expect(onOpen).toHaveBeenCalledWith('t3')
  })

  it('看板还没拉到写「正在读」,没有线程写一句提示', () => {
    holder.backend = fakeBackend(null)
    const { unmount } = render(<BoardList projectId="proj" onOpen={() => {}} />)
    expect(screen.getByTestId('project-board').textContent).toMatch(/正在读看板|Loading the board/)
    unmount()
    holder.backend = fakeBackend([])
    render(<BoardList projectId="proj" onOpen={() => {}} />)
    expect(screen.getByTestId('project-board').textContent).toMatch(/还没有线程|No threads yet/)
  })
})

describe('useHasThreadBoard', () => {
  function Probe({ id }: { id: string }) {
    return <span data-testid="probe">{String(useHasThreadBoard(id))}</span>
  }

  it('按卡片答;数据层没起就叫它起', () => {
    const backend = fakeBackend(THREADS)
    holder.backend = backend
    const { rerender } = render(<Probe id="proj" />)
    expect(screen.getByTestId('probe').textContent).toBe('true')
    expect(backend.start).toHaveBeenCalled()
    rerender(<Probe id="t1" />)
    expect(screen.getByTestId('probe').textContent).toBe('false')
    act(() => backend.store.setState((st) => ({ threads: new Map(st.threads).set('t1', new Map([['c1', thread('c1', { ordinal: 1 })]])) })))
    expect(screen.getByTestId('probe').textContent).toBe('true')
    act(() => backend.store.setState((st) => ({ threads: new Map(st.threads).set('t1', new Map()) })))
    expect(screen.getByTestId('probe').textContent).toBe('false')
  })

  it('新会话列表不在场(旧后端):答 false', () => {
    render(<Probe id="proj" />)
    expect(screen.getByTestId('probe').textContent).toBe('false')
  })
})
