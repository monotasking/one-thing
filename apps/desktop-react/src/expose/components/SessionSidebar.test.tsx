import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { PREVIEW_DELAY_MS } from '../../components/motion'
import { resetChangesSource } from '../../data/changes-source'
import { configureGitPort } from '../../data/git-port'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarOutcome } from '../../data/sessions-sidebar'
import { useSessionSidebarUi } from '../sidebar-store'
import { useExposeStore } from '../store'
import { ExposeView } from './ExposeView'
import { SessionSidebar } from './SessionSidebar'

/**
 * 新会话列表这块面(S4-b 笔 5;10-25 方案一)在 jsdom 里能钉的那几件:两种模式的列表都常驻、切模式只翻显隐(模式钮是
 * 图标分段钮);顶上功能行(聊天模式「新聊天」、编程模式「新会话」先问目录、能在某目录开项目;「搜索」原地变输入框);
 * 编程模式最上面一节「项目」、目录组里只有普通编程会话(置顶图钉 / 提示符),空目录组只有组头且 + 常显;项目那一行
 * 没有动作表;挂上就叫数据层起并盯空间。几何(行高 28、零间隙、箭头离组名 4、红灯中线)与 axe 在真机门
 * `gate:next-sessions`。旧后端下 `ExposeView` 照旧是旧树。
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

function spyOnRowTops() {
  let reads = 0
  const spy = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function offsetTop(this: HTMLElement) {
    reads += 1
    const tree = this.closest('[role="tree"]')
    const rows = tree ? [...tree.querySelectorAll('[data-session-id]')] : []
    return rows.indexOf(this) * 28
  })
  return { count: () => reads, restore: () => spy.mockRestore() }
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

  it('两种模式的列表都常驻;切模式只翻显隐', () => {
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    const chat = screen.getByTestId('session-sidebar-list-chat')
    const coding = screen.getByTestId('session-sidebar-list-coding')
    expect(chat.hasAttribute('data-shown')).toBe(true)
    expect(coding.hasAttribute('data-shown')).toBe(false)
    const row = screen.getByTestId('session-row-code-1')
    act(() => void fireEvent.click(screen.getByRole('radio', { name: /编程|Code/ })))
    expect(coding.hasAttribute('data-shown')).toBe(true)
    expect(chat.hasAttribute('data-shown')).toBe(false)
    // 切换不重挂行(同一个 DOM 节点)。
    expect(screen.getByTestId('session-row-code-1')).toBe(row)
  })

  it('切模式不碰两张列表的 inert,也不读行的位置', () => {
    const backend = fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])
    render(<SessionSidebar backend={backend} />)
    const chat = screen.getByTestId('session-sidebar-list-chat')
    const coding = screen.getByTestId('session-sidebar-list-coding')
    const reads = spyOnRowTops()
    act(() => void fireEvent.click(screen.getByRole('radio', { name: /编程|Code/ })))
    act(() => void fireEvent.click(screen.getByRole('radio', { name: /聊天|Chat/ })))
    expect(reads.count()).toBe(0)
    expect(chat.hasAttribute('inert')).toBe(false)
    expect(coding.hasAttribute('inert')).toBe(false)
    reads.restore()
  })

  it('列表顺序变了才量行的位置,挪了位的行从旧位置滑过去', () => {
    const older = card('older', { updatedAt: now - 5000, createdAt: now - 5000 })
    const newer = card('newer', { updatedAt: now - 1000 })
    const backend = fakeBackend([older, newer], [])
    const reads = spyOnRowTops()
    render(<SessionSidebar backend={backend} />)
    const before = reads.count()
    expect(before).toBeGreaterThan(0)
    act(() => backend.store.setState({ error: 'x' }))
    expect(reads.count()).toBe(before)
    const bumped = { ...older, updatedAt: now }
    act(() => backend.store.setState({ error: null, cards: new Map([[newer.id, newer], [bumped.id, bumped]]) }))
    expect(reads.count()).toBeGreaterThan(before)
    expect(screen.getByTestId('session-row-newer').style.transform).toBe('translateY(-28px)')
    expect(screen.getByTestId('session-row-older').style.transform).toBe('translateY(28px)')
    reads.restore()
  })

  it('编程模式:「项目」一节在最上、项目不进目录组;组里置顶的图钉在组首、提示符;项目念「项目」且没有 ⋯;线程不进;空目录组只有组头', () => {
    useSessionSidebarUi.setState({ mode: 'coding' })
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    const coding = screen.getByTestId('session-sidebar-list-coding')
    const ids = [...coding.querySelectorAll('[data-session-id]')].map((el) => el.getAttribute('data-session-id'))
    expect(ids).toEqual(['proj', 'code-2', 'code-1'])
    const projects = screen.getByTestId('session-sidebar-projects')
    expect(projects.querySelector('[data-testid="session-row-proj"]')).not.toBeNull()
    expect(coding.querySelector('[data-dir="/w/beta"] [data-testid="session-row-proj"]')).toBeNull()
    expect(coding.querySelector('[data-testid="session-row-code-2"] [data-row-glyph]')?.getAttribute('data-row-glyph')).toBe('mark')
    expect(coding.querySelector('[data-testid="session-row-code-1"] [data-row-glyph]')?.getAttribute('data-row-glyph')).toBe('none')
    const project = screen.getByTestId('session-row-proj')
    expect(project.querySelector('[data-row-glyph][role="img"]')).not.toBeNull()
    expect(project.querySelector('[data-testid="session-row-menu-proj"]')).toBeNull()
    expect(project.querySelector('[role="img"]:not([data-row-glyph])')).not.toBeNull()
    expect(coding.querySelector('[data-testid="session-row-t1"]')).toBeNull()
    // 空目录组:没有动作行,组头的 + 常显、箭头紧跟名字。
    const emptyHead = screen.getByTestId('expose-section-dir:/w/empty')
    expect(coding.querySelector('[data-dir="/w/empty"] [role="group"]')).toBeNull()
    expect(emptyHead.hasAttribute('data-actions-shown')).toBe(true)
    expect(emptyHead.getAttribute('data-caret')).toBe('after-label')
    expect(screen.getByTestId('dir-head-new-/w/empty')).toBeTruthy()
    expect(coding.querySelector('[data-testid^="dir-head-menu-"]')).toBeNull()
    expect(coding.querySelector('[data-testid^="session-row-action-"]')).toBeNull()
  })

  it('目录组头悬停一会儿浮出目录预览卡,带组里最近的会话;空目录组的卡没有那一行;开着右键菜单时卡收起', () => {
    vi.useFakeTimers()
    configureGitPort({ ready: async () => undefined, read: async () => ({ kind: 'ok', value: { repo: false } }) as never })
    try {
      useSessionSidebarUi.setState({ mode: 'coding' })
      render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
      act(() => void vi.advanceTimersByTime(1000))
      const head = screen.getByTestId('expose-section-dir:/w/alpha')
      fireEvent.pointerEnter(head)
      expect(screen.queryByTestId('dir-preview')).toBeNull()
      act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS))
      expect(screen.getByTestId('dir-preview').getAttribute('aria-label')).toBe('alpha')
      expect(screen.getByTestId('dir-preview-recent').textContent).toContain('编程二')
      fireEvent.contextMenu(head, { clientX: 10, clientY: 10 })
      expect(screen.queryByTestId('dir-preview')).toBeNull()
      act(() => void vi.advanceTimersByTime(1000))
      const empty = screen.getByTestId('expose-section-dir:/w/empty')
      fireEvent.pointerEnter(empty)
      act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS))
      expect(screen.getByTestId('dir-preview').getAttribute('aria-label')).toBe('empty')
      expect(screen.queryByTestId('dir-preview-recent')).toBeNull()
    } finally {
      vi.useRealTimers()
      configureGitPort(undefined)
      resetChangesSource()
    }
  })

  it('功能行:聊天模式「新聊天」、没有「添加工作目录」;编程模式「新会话」开一张先问目录的菜单', () => {
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    expect(screen.getByTestId('expose-new-session').textContent).toMatch(/新聊天|New chat/)
    expect(screen.queryByTestId('session-sidebar-add-dir')).toBeNull()
    act(() => void fireEvent.click(screen.getByRole('radio', { name: /编程|Code/ })))
    const newRow = screen.getByTestId('expose-new-coding-session')
    expect(newRow.textContent).toMatch(/新会话|New session/)
    expect(newRow.getAttribute('aria-haspopup')).toBe('menu')
    expect(newRow.getAttribute('aria-expanded')).toBe('false')
    act(() => void fireEvent.click(newRow))
    expect(newRow.getAttribute('aria-expanded')).toBe('true')
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent)
    // 目录按最近用过排(alpha 里有今天的会话);下面三个「开项目」。
    expect(items.slice(0, 3)).toEqual(['alpha', 'beta', 'empty'])
    expect(items.slice(3).every((text) => /开项目|Start a project/.test(text ?? ''))).toBe(true)
  })

  it('「在某目录开项目」走那唯一的建会话入口,带上项目这一种', () => {
    const newSession = vi.fn(async () => undefined)
    const original = useExposeStore.getState().newSession
    useExposeStore.setState({ newSession })
    try {
      useSessionSidebarUi.setState({ mode: 'coding' })
      render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
      act(() => void fireEvent.click(screen.getByTestId('expose-new-coding-session')))
      const item = screen.getAllByRole('menuitem').find((el) => /beta/.test(el.textContent ?? '') && /开项目|project/.test(el.textContent ?? ''))
      expect(item).toBeTruthy()
      act(() => void fireEvent.click(item as HTMLElement))
      expect(newSession).toHaveBeenCalledWith('/w/beta', { sessionKind: 'project' })
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      useExposeStore.setState({ newSession: original })
    }
  })

  it('「搜索」那一行点了原地变成输入框;静息时行尾写着快捷键', () => {
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    const searchRow = screen.getByTestId('expose-search-row')
    expect(searchRow.textContent).toMatch(/搜索|Search/)
    expect(searchRow.querySelector('kbd')).not.toBeNull()
    act(() => void fireEvent.click(searchRow))
    expect(document.querySelector('[data-expose-search]')).not.toBeNull()
  })
})

describe('ExposeView 挑哪一张', () => {
  it('旧后端(开关关着):照旧是旧的那棵树,新列表不在', () => {
    render(<ExposeView />)
    expect(screen.queryByTestId('session-sidebar')).toBeNull()
    expect(screen.getByTestId('expose-tree')).toBeTruthy()
  })
})
