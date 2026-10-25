import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarThreadRow } from '../../data/sessions-sidebar'
import { useExposeStore } from '../store'

/**
 * 项目视图(S4-b 笔 5b)在 jsdom 里能钉的那几件:看板按状态排、每行两行字(短号 + 标题 / 状态字 + 原因);信号改了那一行
 * 就地换字(同一个 DOM 节点);点一行进那个线程;线程顶栏「← 项目名 | T<n> 标题」与此刻的状态,点返回进项目;
 * 数据层没起就叫它起。几何、axe 与真后端的往返在真机门 `gate:next-sessions`。
 */

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../data/sessions-sidebar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/sessions-sidebar')>()
  return { ...actual, sessionSidebar: () => holder.backend }
})

const { ProjectBoard, ThreadBand, useIsProject, useIsThread } = await import('./ProjectView')

const NOW = Date.now()
function card(id: string, patch: Partial<SidebarCard> = {}): SidebarCard {
  return {
    id, kind: 'coding', spaceId: 'default', title: id, workdir: '/w/beta', parentId: null, ordinal: null, pinned: false,
    archived: false, channel: false, createdAt: NOW - 1000, updatedAt: NOW - 1000, lastSeq: 1, ...patch,
  }
}
function thread(id: string, patch: Partial<SidebarThreadRow> = {}): SidebarThreadRow {
  return { id, ordinal: 1, title: id, status: 'idle', reason: null, summary: null, since: null, ...patch }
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

const enterSession = vi.fn()
const original = useExposeStore.getState().enterSession
beforeEach(() => {
  enterSession.mockReset()
  useExposeStore.setState({ enterSession })
})
afterEach(() => {
  holder.backend = undefined
  useExposeStore.setState({ enterSession: original })
})

const THREADS = [
  thread('t1', { ordinal: 1, title: '写迁移', status: 'completed', summary: '迁移写完了。顺带补了测试', since: NOW - 3_600_000 }),
  thread('t2', { ordinal: 2, title: '接测试库', status: 'blocked', reason: '等你给测试库的密码', since: NOW - 17 * 60_000 }),
  thread('t3', { ordinal: 3, title: '改接口', status: 'running' }),
]

describe('ProjectBoard', () => {
  it('按状态排(卡住在上、进行中、完成沉底),每行短号 + 标题 / 状态字 + 细节', () => {
    holder.backend = fakeBackend(THREADS)
    render(<ProjectBoard sessionId="proj" />)
    const board = screen.getByTestId('project-board')
    const ids = [...board.querySelectorAll('[data-testid^="project-board-row-"]')].map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual(['project-board-row-t2', 'project-board-row-t3', 'project-board-row-t1'])
    expect(screen.getByTestId('project-board-row-t2').textContent).toContain('T2')
    expect(screen.getByTestId('project-board-row-t2').textContent).toContain('接测试库')
    expect(screen.getByTestId('project-board-status-t2').textContent).toMatch(/卡住 15 分钟|Blocked 15 min/)
    expect(screen.getByTestId('project-board-detail-t2').textContent).toBe('等你给测试库的密码')
    expect(screen.getByTestId('project-board-row-t2').hasAttribute('data-attn')).toBe(true)
    expect(screen.getByTestId('project-board-status-t3').textContent).toMatch(/进行中|Running/)
    expect(screen.queryByTestId('project-board-detail-t3')).toBeNull()
    expect(screen.getByTestId('project-board-status-t1').textContent).toMatch(/^(完成|Done)$/)
    expect(screen.getByTestId('project-board-detail-t1').textContent).toBe('迁移写完了。')
  })

  it('信号改了那一行:就地换字、换位,行是同一个 DOM 节点', () => {
    const backend = fakeBackend(THREADS)
    holder.backend = backend
    render(<ProjectBoard sessionId="proj" />)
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

  it('点一行进那个线程', () => {
    holder.backend = fakeBackend(THREADS)
    render(<ProjectBoard sessionId="proj" />)
    fireEvent.click(screen.getByTestId('project-board-row-t3'))
    expect(enterSession).toHaveBeenCalledWith('t3')
  })

  it('看板还没拉到写「正在读」,没有线程写一句提示', () => {
    holder.backend = fakeBackend(null)
    const { unmount } = render(<ProjectBoard sessionId="proj" />)
    expect(screen.getByTestId('project-board').textContent).toMatch(/正在读看板|Loading the board/)
    unmount()
    holder.backend = fakeBackend([])
    render(<ProjectBoard sessionId="proj" />)
    expect(screen.getByTestId('project-board').textContent).toMatch(/还没有线程|No threads yet/)
  })
})

describe('ThreadBand', () => {
  it('「← 项目名 | T<n> 标题」与此刻的状态;点返回进项目', () => {
    holder.backend = fakeBackend(THREADS)
    render(<ThreadBand sessionId="t2" />)
    expect(screen.getByTestId('thread-band-back').textContent).toContain('支付重构')
    expect(screen.getByTestId('thread-band-title').textContent).toBe('T2 接测试库')
    expect(screen.getByTestId('thread-band-status').getAttribute('data-status')).toBe('blocked')
    expect(screen.getByTestId('thread-band-status').textContent).toMatch(/卡住 15 分钟|Blocked 15 min/)
    fireEvent.click(screen.getByTestId('thread-band-back'))
    expect(enterSession).toHaveBeenCalledWith('proj')
  })

  it('不是线程的会话:什么都不画', () => {
    holder.backend = fakeBackend(THREADS)
    const { container } = render(<ThreadBand sessionId="proj" />)
    expect(container.innerHTML).toBe('')
  })
})

describe('useIsProject / useIsThread', () => {
  function Probe({ id }: { id: string }) {
    return <span data-testid="probe">{`${useIsProject(id)}|${useIsThread(id)}`}</span>
  }

  it('按卡片答;数据层没起就叫它起', () => {
    const backend = fakeBackend(THREADS)
    holder.backend = backend
    const { rerender } = render(<Probe id="proj" />)
    expect(screen.getByTestId('probe').textContent).toBe('true|false')
    expect(backend.start).toHaveBeenCalled()
    rerender(<Probe id="t1" />)
    expect(screen.getByTestId('probe').textContent).toBe('false|true')
  })

  it('新会话列表不在场(旧后端):两样都答 false', () => {
    render(<Probe id="proj" />)
    expect(screen.getByTestId('probe').textContent).toBe('false|false')
  })
})
