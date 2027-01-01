import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { PREVIEW_DELAY_MS } from '../../components/motion'
import { resetChangesSource } from '../../data/changes-source'
import { configureGitPort } from '../../data/git-port'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarOutcome } from '../../data/sessions-sidebar'
import { useSessionStatus } from '../../data/session-status'
import { useSessionSidebarUi } from '../sidebar-store'
import { pairRefOf } from '../../content/kinds/pair-ref'
import { pairContentKind } from '../../content/kinds/pair'
import { CENTER_REGION } from '../../workbench/regions'
import { makeLeaf } from '../../workbench/tree'
import { useWorkbenchStore } from '../../workbench/store'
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
    channel: false, createdAt: now - 1000, updatedAt: now - 1000,
    /* 「新会话」的判据是这一格缺席 / null(还没人说过一句话),所以夹具缺省让它跟着 `updatedAt` 走;
     * 要造新会话就显式写 null(后面的展开会盖掉这一格)。 */
    lastUserMessageAt: patch.updatedAt ?? now - 1000, lastSeq: 1, ...patch,
  }
}

function fakeBackend(cards: SidebarCard[], dirs: string[]) {
  const store = createStore<SessionSidebarState>(() => ({
    phase: 'ready',
    complete: true,
    error: null,
    cards: new Map(cards.map((c) => [c.id, c])),
    dirs: { spaceId: 'default', items: dirs.map((path) => ({ path, addedAt: null, activeAt: now })) },
    threads: new Map([['proj', new Map([['t1', { id: 't1', ordinal: 1, title: '线程', status: 'waiting-approval' as const, doing: null, wants: null, reason: null, summary: null, since: null }]])]]),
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
  useSessionSidebarUi.setState({ mode: 'chat', codingOrder: 'dir', query: '', searching: false, collapsed: {}, activeId: null, focusVisible: false, renamingId: null })
  useWorkbenchStore.getState().reset()
})

afterEach(() => {
  useWorkbenchStore.getState().reset()
  useSessionSidebarUi.setState({ mode: 'chat' })
  useSessionStatus.getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
})

describe('SessionSidebar', () => {
  it('挂上就叫数据层起、盯当前空间', () => {
    const backend = fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])
    render(<SessionSidebar backend={backend} />)
    expect(backend.start).toHaveBeenCalled()
    expect(backend.watchSpace).toHaveBeenCalledWith('default')
  })

  it('工作目录按住组头能拖着换位,次序记在本机;搜索时拖不动', async () => {
    const rect = (top: number) => ({ top, bottom: top + 40, height: 40, left: 0, right: 200, width: 200, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const dirs = [...document.querySelectorAll('[data-dir]')]
      return rect(Math.max(0, dirs.indexOf(this)) * 40)
    })
    useSessionSidebarUi.setState({ mode: 'coding', dirOrder: { default: ['/w/alpha', '/w/beta', '/w/empty'] } })
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    const order = () => [...document.querySelectorAll<HTMLElement>('[data-dir]')].map((el) => el.dataset.dir)
    const drag = () => {
      const head = document.querySelector('[data-dir="/w/alpha"] [data-section-id]')!
      const send = (type: string, y: number) => head.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientY: y }))
      act(() => {
        send('pointerdown', 10)
        send('pointermove', 100)
        send('pointerup', 100)
      })
    }
    drag()
    expect(order()).toEqual(['/w/beta', '/w/empty', '/w/alpha'])
    expect(useSessionSidebarUi.getState().dirOrder.default).toEqual(['/w/beta', '/w/empty', '/w/alpha'])
    act(() => useSessionSidebarUi.setState({ query: '/w/' }))
    drag()
    expect(useSessionSidebarUi.getState().dirOrder.default).toEqual(['/w/beta', '/w/empty', '/w/alpha'])
    await new Promise((resolve) => setTimeout(resolve, 5))
    spy.mockRestore()
    useSessionSidebarUi.setState({ dirOrder: {} })
  })

  it('编程列表能切成按活动时间排:项目和会话排成一列、没有节头,选择记在本机;聊天模式没有这颗钮', () => {
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta'])} />)
    expect(screen.queryByTestId('session-sidebar-order')).toBeNull()
    act(() => useSessionSidebarUi.getState().setMode('coding'))
    expect(document.querySelectorAll('[data-dir]')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('session-sidebar-order'))
    expect(screen.getByTestId('session-sidebar-order-dir').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByTestId('session-sidebar-order-activity'))
    expect(screen.queryByTestId('session-sidebar-order-activity')).toBeNull()
    expect(document.querySelectorAll('[data-dir]')).toHaveLength(0)
    const list = screen.getByTestId('session-sidebar-list-coding')
    const heads = [...list.querySelectorAll<HTMLElement>('[data-section-id]')].map((el) => el.dataset.sectionId)
    expect(heads.filter((id) => id !== 'automations')).toEqual([])
    expect([...list.querySelectorAll<HTMLElement>('[data-session-id]')].map((el) => el.dataset.sessionId)).toEqual(['code-2', 'code-1', 'proj'])
    expect(JSON.parse(localStorage.getItem('onething.session-sidebar') ?? '{}').state.codingOrder).toBe('activity')
  })

  it('分屏的合并项:两条会话只占一行,行上写着两个名字(点它 = 切整格)', () => {
    // 真的那一种自己注册(模块级副作用);列表只读它的 `composite.parts`。
    void pairContentKind
    const pair = pairRefOf({ kind: 'session', key: 'chat-a' }, { kind: 'session', key: 'chat-b' })
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: makeLeaf('leaf-pair', [pair], 0) },
      hidden: [],
      focusLeafId: 'leaf-pair',
    })
    const backend = fakeBackend([card('chat-a', { title: '聊天甲' }), card('chat-b', { title: '聊天乙' })], [])
    render(<SessionSidebar backend={backend} />)
    const row = screen.getByTestId('session-row-chat-a')
    expect(row.textContent).toContain('聊天甲')
    expect(row.textContent).toContain('聊天乙')
    // 第二格不再单独占一行:两格是一格分屏。
    expect(screen.queryByTestId('session-row-chat-b')).toBeNull()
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

  it('开着的聊天选了工作目录:左栏跟着切到编程那一侧;别的会话变了不切', () => {
    const backend = fakeBackend(CARDS, ['/w/alpha'])
    useExposeStore.setState({ currentSessionId: 'chat-a' })
    render(<SessionSidebar backend={backend} />)
    const become = (changed: SidebarCard) => act(() => void backend.store.setState((state) => ({ cards: new Map(state.cards).set(changed.id, changed) })))
    become(card('chat-b', { kind: 'coding', workdir: '/w/alpha' }))
    expect(useSessionSidebarUi.getState().mode).toBe('chat')
    become(card('chat-a', { title: '聊天甲', kind: 'coding', workdir: '/w/alpha' }))
    expect(useSessionSidebarUi.getState().mode).toBe('coding')
  })

  /** 一组编程会话(`/w/alpha`),时刻从旧到新排好。 */
  const groupCards = (...specs: { id: string; ago: number }[]) =>
    specs.map((spec) => card(spec.id, { kind: 'coding', workdir: '/w/alpha', updatedAt: now - spec.ago, lastUserMessageAt: now - spec.ago }))

  const idsInCoding = () =>
    [...screen.getByTestId('session-sidebar-list-coding').querySelectorAll('[data-session-id]')].map((el) => el.getAttribute('data-session-id'))

  /** 点组头 = 真的那一下收 / 展(SectionHead 的 onClick → `toggleHead`)。 */
  const clickHead = (head: string) => act(() => void fireEvent.click(screen.getByTestId(`expose-section-${head}`)))

  it('展开:一节先摊 8 行 + 一行「显示更多」,点了再多摊一批(2026-11-14)', () => {
    const cards = Array.from({ length: 10 }, (_, i) => card(`s${i}`, { kind: 'coding', workdir: '/w/alpha', updatedAt: now - i * 1000 }))
    useSessionSidebarUi.setState({ mode: 'coding' })
    render(<SessionSidebar backend={fakeBackend(cards, ['/w/alpha'])} />)
    expect(idsInCoding()).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7'])
    // 这一行读的是字典里的两句(「显示更多 · 还有 N 条」)—— 这里只钉它把剩下的条数报出来了。
    expect(screen.getByTestId('expose-more-dir:/w/alpha').textContent).toContain('2')
    act(() => void fireEvent.click(screen.getByTestId('expose-more-dir:/w/alpha')))
    expect(idsInCoding()).toHaveLength(10)
    expect(screen.queryByTestId('expose-more-dir:/w/alpha')).toBeNull()
  })

  it('收起:默认一条都不摊;折叠那一刻正在跑的摊着,而且跑完之后不撤', () => {
    const cards = groupCards({ id: 'quiet', ago: 10_000 }, { id: 'run', ago: 30_000 })
    useSessionSidebarUi.setState({ mode: 'coding' })
    useSessionStatus.setState({ byId: { run: { running: true, runningBranches: [], pendingPermissions: 0, lastRunOutcome: null } } })
    render(<SessionSidebar backend={fakeBackend(cards, ['/w/alpha'])} />)
    clickHead('dir:/w/alpha')
    expect(idsInCoding()).toEqual(['run'])
    // 跑完了:粘住,不消失。
    act(() => useSessionStatus.setState({ byId: {} }))
    expect(idsInCoding()).toEqual(['run'])
    // 再收 / 展一次才重算:展开全摊 → 再收起,这次一条都不在跑 → 一条不留。
    clickHead('dir:/w/alpha')
    expect(idsInCoding()).toHaveLength(2)
    clickHead('dir:/w/alpha')
    expect(idsInCoding()).toEqual([])
  })

  it('收起期间新建的会话摊在收起组里;说上话了也不撤;再收展才收起来', () => {
    const backend = fakeBackend(groupCards({ id: 'old', ago: 60_000 }), ['/w/alpha'])
    useSessionSidebarUi.setState({ mode: 'coding' })
    render(<SessionSidebar backend={backend} />)
    clickHead('dir:/w/alpha')
    expect(idsInCoding()).toEqual([])
    const fresh = card('code-new', { kind: 'coding', workdir: '/w/alpha', title: '新会话', createdAt: Date.now() })
    act(() => backend.store.setState({ cards: new Map([...backend.store.getState().cards, [fresh.id, fresh]]) }))
    expect(idsInCoding()).toEqual(['code-new'])
    // 说了第一句话(`lastUserMessageAt` 落下来)也不撤。
    act(() => backend.store.setState({ cards: new Map([...backend.store.getState().cards, [fresh.id, { ...fresh, lastUserMessageAt: Date.now() }]]) }))
    expect(idsInCoding()).toEqual(['code-new'])
    // 再收 / 展一次:这条已经不是「收起期间新建的」了,回到真收起。
    clickHead('dir:/w/alpha')
    clickHead('dir:/w/alpha')
    expect(idsInCoding()).toEqual([])
  })

  it('收起的一节里,聊天区此刻打开的那条摊着;选中换到另一条就换那一条(2026-11-14)', () => {
    const cards = groupCards({ id: 'one', ago: 10_000 }, { id: 'two', ago: 20_000 })
    useSessionSidebarUi.setState({ mode: 'coding' })
    render(<SessionSidebar backend={fakeBackend(cards, ['/w/alpha'])} />)
    clickHead('dir:/w/alpha')
    expect(idsInCoding()).toEqual([])
    act(() => useExposeStore.setState({ currentSessionId: 'one' }))
    expect(idsInCoding()).toEqual(['one'])
    act(() => useExposeStore.setState({ currentSessionId: 'two' }))
    expect(idsInCoding()).toEqual(['two'])
  })

  it('收起的一节里粘住的 id 不在了(会话被删)就画空,不留空行', () => {
    const backend = fakeBackend(groupCards({ id: 'gone', ago: 10_000 }), ['/w/alpha'])
    useSessionSidebarUi.setState({ mode: 'coding' })
    render(<SessionSidebar backend={backend} />)
    clickHead('dir:/w/alpha')
    // 收起那一刻没人在跑、也不是新建的 → 一条不留。
    expect(idsInCoding()).toEqual([])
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
    // 发了一条新消息:排序读的是 `lastUserMessageAt`,它跟着一起抬。
    const bumped = { ...older, updatedAt: now, lastUserMessageAt: now }
    act(() => backend.store.setState({ error: null, cards: new Map([[newer.id, newer], [bumped.id, bumped]]) }))
    expect(reads.count()).toBeGreaterThan(before)
    expect(screen.getByTestId('session-row-newer').style.transform).toBe('translateY(-28px)')
    expect(screen.getByTestId('session-row-older').style.transform).toBe('translateY(28px)')
    reads.restore()
  })

  /*
   * 2026-11-25 用户:「收起一个 group,别的 group 也像在收」—— FLIP 排序动画(orderKey 一变就跑)
   * 把「行进出」也当成了「换位置」:收起的组上面少了几行,下面每一行都 `translateY` 滑上去,
   * 看上去就是那一整组也在收。排序动画只该服务「同一批行换位置」。
   */
  it('收起一组不让别的组的行滑过去(行进出不是重排)', () => {
    const cards = [
      card('a1', { kind: 'coding', workdir: '/w/alpha', updatedAt: now - 3000, lastUserMessageAt: now - 3000 }),
      card('a2', { kind: 'coding', workdir: '/w/alpha', updatedAt: now - 2000, lastUserMessageAt: now - 2000 }),
      card('b1', { kind: 'coding', workdir: '/w/beta', updatedAt: now - 1000, lastUserMessageAt: now - 1000 }),
    ]
    useSessionSidebarUi.setState({ mode: 'coding' })
    const reads = spyOnRowTops()
    try {
      render(<SessionSidebar backend={fakeBackend(cards, ['/w/alpha', '/w/beta'])} />)
      clickHead('dir:/w/alpha')
      expect(idsInCoding()).toEqual(['b1'])
      // 活下来的那一行当场落到新位置,不播那 240ms 的滑行。
      expect(screen.getByTestId('session-row-b1').style.transform).toBe('')
    } finally {
      reads.restore()
    }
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
    // 2026-12-25 卡片分层样稿:普通会话行首只画一颗淡点(置顶的照旧画图钉,项目照旧念「项目」)。
    expect(coding.querySelector('[data-testid="session-row-code-1"] [data-row-glyph]')?.getAttribute('data-row-glyph')).toBe('quiet')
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

  it('功能行:聊天模式「新聊天」、没有「添加工作目录」;编程模式「新建」不开菜单,直接建', () => {
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    expect(screen.getByTestId('expose-new-session').textContent).toMatch(/新聊天|New chat/)
    expect(screen.queryByTestId('session-sidebar-add-dir')).toBeNull()
    act(() => void fireEvent.click(screen.getByRole('radio', { name: /编程|Code/ })))
    const newRow = screen.getByTestId('expose-new-coding-session')
    expect(newRow.textContent).toMatch(/^(新建|New)(?! session)/)
    expect(newRow.getAttribute('aria-haspopup')).toBeNull()
  })

  const withNewSession = (body: (newSession: ReturnType<typeof vi.fn>) => void) => {
    const newSession = vi.fn(async () => undefined)
    const original = useExposeStore.getState().newSession
    useExposeStore.setState({ newSession })
    try {
      body(newSession)
    } finally {
      useExposeStore.setState({ newSession: original })
      useSessionSidebarUi.setState({ lastOpen: { chat: null, coding: null } })
    }
  }

  it('编程模式「新建」跟着上一次选中那条的目录', () => {
    withNewSession((newSession) => {
      useSessionSidebarUi.setState({ mode: 'coding', lastOpen: { chat: null, coding: 't1' } })
      render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
      act(() => void fireEvent.click(screen.getByTestId('expose-new-coding-session')))
      expect(newSession).toHaveBeenCalledWith('/w/beta', undefined)
      expect(screen.queryByRole('menu')).toBeNull()
    })
  })

  it('编程模式「新建」没选过会话时用列表第一个目录', () => {
    withNewSession((newSession) => {
      useSessionSidebarUi.setState({ mode: 'coding', lastOpen: { chat: null, coding: null } })
      render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
      const first = screen.getAllByTestId(/^dir-head-new-/)[0].getAttribute('data-testid')?.replace('dir-head-new-', '')
      act(() => void fireEvent.click(screen.getByTestId('expose-new-coding-session')))
      expect(newSession).toHaveBeenCalledWith(first, undefined)
    })
  })

  it('编程模式一个目录都没有时,「新建」开那张菜单让人加目录', () => {
    withNewSession((newSession) => {
      useSessionSidebarUi.setState({ mode: 'coding', lastOpen: { chat: null, coding: null } })
      render(<SessionSidebar backend={fakeBackend([card('chat-a', { title: '聊天甲' })], [])} />)
      const newRow = screen.getByTestId('expose-new-coding-session')
      expect(newRow.getAttribute('aria-haspopup')).toBe('menu')
      act(() => void fireEvent.click(newRow))
      expect(screen.getByRole('menu')).toBeTruthy()
      expect(newSession).not.toHaveBeenCalled()
    })
  })

  it('目录行右键菜单里「在这里开项目」走那唯一的建会话入口,带上项目这一种', () => {
    withNewSession((newSession) => {
      useSessionSidebarUi.setState({ mode: 'coding' })
      render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
      const head = screen.getByTestId('dir-head-new-/w/beta').closest('[data-dir-head], [role="treeitem"], div') as HTMLElement
      act(() => void fireEvent.contextMenu(head, { clientX: 10, clientY: 10 }))
      const item = screen.getAllByRole('menuitem').find((el) => /beta/.test(el.textContent ?? '') && /开项目|project/.test(el.textContent ?? ''))
      expect(item).toBeTruthy()
      act(() => void fireEvent.click(item as HTMLElement))
      expect(newSession).toHaveBeenCalledWith('/w/beta', { sessionKind: 'project' })
    })
  })

  /* 2026-12-25 卡片分层样稿:搜索从一行文字变成入口一排右边的方钮,点了在这一排下面展开输入框。 */
  it('「搜索」那颗方钮点了原地展开输入框;主按钮「新聊天」带着快捷键', () => {
    render(<SessionSidebar backend={fakeBackend(CARDS, ['/w/alpha', '/w/beta', '/w/empty'])} />)
    const searchRow = screen.getByTestId('expose-search-row')
    expect(searchRow.getAttribute('aria-label')).toMatch(/搜索|Search/)
    expect(screen.getByTestId('expose-new-session').querySelector('kbd')).not.toBeNull()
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

