import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { presentToolCard } from '../../content/assemble/present'
import type { BlockCtx } from '../../content/blocks/registry'
import type { ProjectedToolCall } from '../../content/model/segments'
import type { SessionSidebarBackend, SessionSidebarState, SidebarThreadRow } from '../../data/sessions-sidebar'

/**
 * 主聊天里「开了线程」那张卡(10-25 方案一):头一行「开了线程」、一个线程一行(T 号、标题、状态 · 时长、›);状态跟着
 * 看板那一份就地变(同一个 DOM 节点);正在抽屉里看的那一行带选中;点一行 = 抽屉翻到那个线程(收着就先开);
 * 调用还在跑时那一行写标题与「正在开…」;新会话列表不在场时退回工具卡。真后端的往返在 `gate:next-sessions` ⑫。
 */

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../data/sessions-sidebar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/sessions-sidebar')>()
  return { ...actual, sessionSidebar: () => holder.backend }
})

const { ThreadToolCard, cardThreadsOf } = await import('./ThreadToolCard')
const { useProjectDrawerStore } = await import('../project-drawer')

const T0 = 1_700_000_000_000
const NOW = Date.now()

function call(id: string, toolName: string, patch: Record<string, unknown> = {}): ProjectedToolCall {
  return { id, toolId: toolName, toolName, arguments: {}, status: 'completed', timestamp: T0, ...patch } as unknown as ProjectedToolCall
}
const opened = (id: string, ordinal: number, sessionId: string, title: string) =>
  call(id, 'thread_open', {
    arguments: { title, instructions: '开工' },
    result: { output: `线程 T${ordinal} 已开,会话 id ${sessionId};指令已发过去,它在后台自己跑。` },
  })
function thread(id: string, patch: Partial<SidebarThreadRow> = {}): SidebarThreadRow {
  return { id, ordinal: 1, title: id, status: 'idle', reason: null, summary: null, since: null, ...patch }
}

function fakeBackend(threads: SidebarThreadRow[]) {
  const store = createStore<SessionSidebarState>(() => ({
    phase: 'ready',
    complete: true,
    error: null,
    cards: new Map(),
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

const ctx = { sessionId: 'proj' } as BlockCtx

beforeEach(() => {
  useProjectDrawerStore.setState({ bySession: {} })
})
afterEach(() => {
  holder.backend = undefined
})

describe('cardThreadsOf:卡上的线程', () => {
  it('按调用先后、一个线程一行:开线程按会话 id 认,发话按短号认,同一个线程只一行', () => {
    const rows = new Map([
      ['s1', thread('s1', { ordinal: 1, title: '写迁移' })],
      ['s2', thread('s2', { ordinal: 2, title: '接测试库' })],
    ])
    const card = presentToolCard([
      opened('o1', 1, 's1', '写迁移'),
      opened('o2', 2, 's2', '接测试库'),
      call('x1', 'thread_send', { arguments: { thread: 'T1', text: '顺便补测试' } }),
    ])
    const out = cardThreadsOf(card.steps, rows)
    expect(out.map((one) => one.threadId)).toEqual(['s1', 's2'])
    expect(out[0].row?.title).toBe('写迁移')
  })

  it('还认不出线程的那一步(调用在跑)按调用记一行,写参数里的标题', () => {
    const card = presentToolCard([call('o1', 'thread_open', { status: 'executing', arguments: { title: '补测试' } })])
    const out = cardThreadsOf(card.steps, new Map())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ key: 'call:o1', threadId: null, title: '补测试' })
  })
})

describe('ThreadToolCard', () => {
  const card = presentToolCard([opened('o1', 1, 's1', '写迁移'), opened('o2', 2, 's2', '接测试库')])

  it('头一行「开了线程」;一个线程一行:T 号、标题、状态 · 时长、›', () => {
    holder.backend = fakeBackend([
      thread('s1', { ordinal: 1, title: '写迁移', status: 'running' }),
      thread('s2', { ordinal: 2, title: '接测试库', status: 'blocked', reason: '等密码', since: NOW - 17 * 60_000 }),
    ])
    render(<ThreadToolCard card={card} ctx={ctx} />)
    expect(screen.getByTestId('thread-tool-card-head').textContent).toMatch(/开了线程|Opened threads/)
    const running = screen.getByTestId('thread-tool-row-s1')
    expect(running.textContent).toContain('T1')
    expect(running.textContent).toContain('写迁移')
    expect(running.getAttribute('data-tool-tone')).toBe('busy')
    expect(screen.getByTestId('thread-tool-status-s1').textContent).toMatch(/^(进行中|Running)$/)
    expect(screen.getByTestId('thread-tool-status-s2').textContent).toMatch(/卡住 · 15 分钟|Blocked · 15 min/)
    expect(screen.getByTestId('thread-tool-row-s2').getAttribute('data-tool-tone')).toBeNull()
  })

  it('状态跟着看板那一份就地变(同一个 DOM 节点)', () => {
    const backend = fakeBackend([thread('s1', { ordinal: 1, title: '写迁移', status: 'running' }), thread('s2', { ordinal: 2 })])
    holder.backend = backend
    render(<ThreadToolCard card={card} ctx={ctx} />)
    const row = screen.getByTestId('thread-tool-row-s1')
    act(() => {
      backend.store.setState({
        threads: new Map([['proj', new Map([
          ['s1', thread('s1', { ordinal: 1, title: '写迁移', status: 'completed', summary: '写完了。' })],
          ['s2', thread('s2', { ordinal: 2 })],
        ])]]),
      })
    })
    expect(screen.getByTestId('thread-tool-row-s1')).toBe(row)
    expect(row.getAttribute('data-status')).toBe('completed')
    expect(screen.getByTestId('thread-tool-status-s1').textContent).toMatch(/^(完成|Done)$/)
  })

  it('点一行:抽屉翻到那个线程(收着就先开);正在看的那一行带选中', () => {
    holder.backend = fakeBackend([thread('s1', { ordinal: 1 }), thread('s2', { ordinal: 2 })])
    useProjectDrawerStore.getState().close('proj')
    render(<ThreadToolCard card={card} ctx={ctx} />)
    expect(screen.getByTestId('thread-tool-row-s2').getAttribute('aria-current')).toBeNull()
    fireEvent.click(screen.getByTestId('thread-tool-row-s2'))
    expect(useProjectDrawerStore.getState().bySession.proj).toMatchObject({ open: true, thread: 's2' })
    expect(screen.getByTestId('thread-tool-row-s2').getAttribute('aria-current')).toBe('true')
    expect(screen.getByTestId('thread-tool-row-s1').getAttribute('aria-current')).toBeNull()
    act(() => useProjectDrawerStore.getState().close('proj'))
    expect(screen.getByTestId('thread-tool-row-s2').getAttribute('aria-current')).toBeNull()
  })

  it('调用还在跑:那一行写标题与「正在开…」、图标呼吸、不可点', () => {
    holder.backend = fakeBackend([])
    const live = presentToolCard([call('o1', 'thread_open', { status: 'executing', startTime: T0, arguments: { title: '补测试' } })])
    render(<ThreadToolCard card={live} ctx={ctx} />)
    const row = screen.getByTestId('thread-tool-row-o1')
    expect(row.textContent).toContain('补测试')
    expect(screen.getByTestId('thread-tool-status-o1').textContent).toMatch(/正在开|Opening/)
    expect(row.getAttribute('data-tool-tone')).toBe('busy')
    expect(row.getAttribute('aria-disabled')).toBe('true')
  })

  it('新会话列表不在场(旧后端):退回工具卡', () => {
    const { container } = render(<ThreadToolCard card={card} ctx={ctx} />)
    expect(screen.queryByTestId('thread-tool-card')).toBeNull()
    expect(container.querySelector('[data-tool-card]')).not.toBeNull()
  })
})
