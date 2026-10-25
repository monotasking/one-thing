import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarOutcome } from '../../data/sessions-sidebar'
import { useSessionSidebarUi } from '../sidebar-store'
import { ExposeView } from './ExposeView'
import { SessionSidebar } from './SessionSidebar'

/**
 * 新会话列表这块面(S4-b 笔 5)在 jsdom 里能钉的那几件:两种模式的列表都常驻、切模式只翻显隐;编程模式的行形
 * (置顶图钉 / 提示符 / 项目看板念「项目」);项目那一行没有动作表;空目录组的动作行;挂上就叫数据层起并盯空间。
 * 几何与 axe 在真机门 `gate:next-sessions`。旧后端下 `ExposeView` 照旧是旧树。
 */

const now = Date.now()
function card(id: string, patch: Partial<SidebarCard> = {}): SidebarCard {
  return {
    id, kind: 'chat', spaceId: 'default', title: id, workdir: null, parentId: null, ordinal: null, pinned: false, archived: false,
    channel: false, createdAt: now - 1000, updatedAt: now - 1000, lastSeq: 1, ...patch,
  }
}

function fakeBackend(cards: SidebarCard[], dirs: string[]) {
  const store = createStore<SessionSidebarState>(() => ({
    phase: 'ready',
    complete: true,
    error: null,
    cards: new Map(cards.map((c) => [c.id, c])),
    dirs: { spaceId: 'default', items: dirs.map((path) => ({ path, addedAt: null, activeAt: now })) },
    threads: new Map([['proj', new Map([['t1', { id: 't1', ordinal: 1, title: '线程', status: 'waiting-approval' as const, reason: null, summary: null, since: null }]])]]),
  }))
  const ok = vi.fn(async (): Promise<SidebarOutcome> => ({ ok: true }))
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

const CARDS = [
  card('chat-a', { title: '聊天甲' }),
  card('code-1', { kind: 'coding', workdir: '/w/alpha', title: '编程一' }),
  card('code-2', { kind: 'coding', workdir: '/w/alpha', title: '编程二', pinned: true }),
  card('proj', { kind: 'project', workdir: '/w/beta', title: '项目己' }),
  card('t1', { kind: 'coding', workdir: '/w/beta', parentId: 'proj', title: '线程' }),
]

beforeEach(() => {
  useSessionSidebarUi.setState({ mode: 'chat', query: '', searching: false, collapsed: {}, activeId: null, focusVisible: false, renamingId: null })
})

afterEach(() => {
  useSessionSidebarUi.setState({ mode: 'chat' })
})

describe('SessionSidebar', () => {
  it('挂上就叫数据层起、盯当前空间', () => {
    const backend = fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])
    render(<SessionSidebar backend={backend} />)
    expect(backend.start).toHaveBeenCalled()
    expect(backend.watchSpace).toHaveBeenCalledWith('default')
  })

  it('两种模式的列表都常驻;切模式只翻显隐(不在场的那张 inert)', () => {
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    const chat = screen.getByTestId('session-sidebar-list-chat')
    const coding = screen.getByTestId('session-sidebar-list-coding')
    expect(chat.hasAttribute('data-shown')).toBe(true)
    expect(coding.hasAttribute('inert')).toBe(true)
    const row = screen.getByTestId('session-row-code-1')
    act(() => void fireEvent.click(screen.getByRole('tab', { name: /编程|Code/ })))
    expect(coding.hasAttribute('data-shown')).toBe(true)
    expect(chat.hasAttribute('inert')).toBe(true)
    // 切换不重挂行(同一个 DOM 节点)。
    expect(screen.getByTestId('session-row-code-1')).toBe(row)
  })

  it('编程模式:置顶的图钉在组首、提示符、项目念「项目」且没有 ⋯;线程不进;空目录一行动作行', () => {
    useSessionSidebarUi.setState({ mode: 'coding' })
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    const coding = screen.getByTestId('session-sidebar-list-coding')
    const ids = [...coding.querySelectorAll('[data-session-id]')].map((el) => el.getAttribute('data-session-id'))
    expect(ids).toEqual(['code-2', 'code-1', 'proj'])
    expect(coding.querySelector('[data-testid="session-row-code-2"] [data-row-glyph]')?.getAttribute('data-row-glyph')).toBe('mark')
    expect(coding.querySelector('[data-testid="session-row-code-1"] [data-row-glyph]')?.getAttribute('data-row-glyph')).toBe('none')
    const project = screen.getByTestId('session-row-proj')
    expect(project.querySelector('[data-row-glyph][role="img"]')).not.toBeNull()
    expect(project.querySelector('[data-testid="session-row-menu-proj"]')).toBeNull()
    expect(project.querySelector('[role="img"]:not([data-row-glyph])')).not.toBeNull()
    expect(coding.querySelector('[data-testid="session-row-t1"]')).toBeNull()
    expect(coding.querySelector('[data-testid="session-row-action-start:/w/empty"]')).not.toBeNull()
  })
})

describe('ExposeView 挑哪一张', () => {
  it('旧后端(开关关着):照旧是旧的那棵树,新列表不在', () => {
    render(<ExposeView />)
    expect(screen.queryByTestId('session-sidebar')).toBeNull()
    expect(screen.getByTestId('expose-tree')).toBeTruthy()
  })
})
