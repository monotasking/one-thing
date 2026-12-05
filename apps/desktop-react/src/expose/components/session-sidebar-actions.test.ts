import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { PickDirectoryOutcome } from '../../data/dialog-port'
import type { SessionSidebarBackend, SessionSidebarState, SidebarCard, SidebarOutcome } from '../../data/sessions-sidebar'
import { translate, type TFn } from '../../i18n'
import { zh } from '../../i18n/zh'
import { useSessionSidebarUi } from '../sidebar-store'
import { createSidebarActions, type SidebarActionEnv } from './session-sidebar-actions'

/**
 * 新会话列表上的动作(S4-b 笔 5;10-25 方案一加「在某目录开项目」):点了之后数据怎么走 —— 调哪一口写、成了播什么、没成弹什么(按错误码转人话)、
 * 新建走哪一条、加目录走系统对话框。数据层与环境都是假的,不起组件树。
 */

const t: TFn = (key, vars) => translate('zh', key, vars)
const OK: SidebarOutcome = { ok: true }

function card(patch: Partial<SidebarCard> = {}): SidebarCard {
  return {
    id: 's1', kind: 'coding', spaceId: 'default', title: '排查 vite', workdir: '/w', parentId: null, ordinal: null, pinned: false,
    archived: false, channel: false, createdAt: 1, updatedAt: 2, lastSeq: 3, ...patch,
  }
}

function fakeBackend() {
  const store = createStore<SessionSidebarState>(() => ({
    phase: 'ready', complete: true, error: null, cards: new Map(), dirs: null, threads: new Map(),
  }))
  const write = () => vi.fn(async (..._args: unknown[]): Promise<SidebarOutcome> => OK)
  const backend = {
    store,
    start: vi.fn(),
    watchSpace: vi.fn(),
    refreshDirs: vi.fn(),
    dispose: vi.fn(),
    rename: write(),
    setPinned: write(),
    setArchived: write(),
    remove: write(),
    setWorkdir: write(),
    addDir: write(),
    removeDir: write(),
  }
  return backend satisfies SessionSidebarBackend
}

function fakeEnv(patch: Partial<SidebarActionEnv> = {}) {
  const env = {
    t,
    notify: vi.fn(),
    announce: vi.fn(),
    newSession: vi.fn(async (_workdir: string | null): Promise<string | undefined> => 'new-id'),
    closeSession: vi.fn(),
    pickDirectory: vi.fn(async (_title: string): Promise<PickDirectoryOutcome> => ({ kind: 'picked', path: '/picked' })),
  }
  return { ...env, ...patch } as typeof env
}

afterEach(() => {
  useSessionSidebarUi.setState({ collapsed: {}, lastOpen: { chat: null, coding: null } })
})

describe('createSidebarActions', () => {
  it('置顶:调 setPinned(取反),成了播一句', async () => {
    const backend = fakeBackend()
    const env = fakeEnv()
    await createSidebarActions(backend, env).togglePin(card())
    expect(backend.setPinned).toHaveBeenCalledWith('s1', true)
    expect(env.announce).toHaveBeenCalledWith(zh['expose.pinnedAnnounce'].replace('{name}', '排查 vite'))
    expect(env.notify).not.toHaveBeenCalled()
  })

  it('没成弹一条 error 通知,正文按错误码转人话、原话留在 detail', async () => {
    const backend = fakeBackend()
    backend.setWorkdir.mockResolvedValueOnce({ ok: false, code: 'SESSION_RUNNING', message: '有轮在跑' })
    const env = fakeEnv()
    const ok = await createSidebarActions(backend, env).changeWorkdir(card(), '/v')
    expect(ok).toBe(false)
    expect(env.notify).toHaveBeenCalledWith({
      level: 'error',
      source: 'session.sidebar',
      title: zh['sessionSidebar.failed.workdir'],
      body: zh['sessionSidebar.error.sessionRunning'],
      detail: '有轮在跑',
    })
  })

  it('改名:空的、没变的都不发;变了才调 rename(去掉首尾空白)', async () => {
    const backend = fakeBackend()
    const actions = createSidebarActions(backend, fakeEnv())
    await actions.rename(card(), '   ')
    await actions.rename(card(), '排查 vite')
    expect(backend.rename).not.toHaveBeenCalled()
    await actions.rename(card(), '  新名字 ')
    expect(backend.rename).toHaveBeenCalledWith('s1', '新名字')
  })

  it('删:先把它从开着的格子里摘掉,再删;删了就忘掉「上次打开」', async () => {
    const backend = fakeBackend()
    const env = fakeEnv()
    useSessionSidebarUi.setState({ lastOpen: { chat: null, coding: 's1' } })
    const order: string[] = []
    env.closeSession.mockImplementation(() => order.push('close'))
    backend.remove.mockImplementation(async () => {
      order.push('remove')
      return OK
    })
    await createSidebarActions(backend, env).remove(card())
    expect(order).toEqual(['close', 'remove'])
    expect(useSessionSidebarUi.getState().lastOpen.coding).toBeNull()
  })

  it('归档:成了播一句、忘掉「上次打开」', async () => {
    const backend = fakeBackend()
    const env = fakeEnv()
    useSessionSidebarUi.setState({ lastOpen: { chat: 's1', coding: null } })
    await createSidebarActions(backend, env).archive(card({ kind: 'chat', workdir: null }))
    expect(backend.setArchived).toHaveBeenCalledWith('s1', true)
    expect(env.announce).toHaveBeenCalled()
    expect(useSessionSidebarUi.getState().lastOpen.chat).toBeNull()
  })

  it('新建:聊天不带目录;编程带目录,**不展开那一组**(2026-11-14),建成后重拉目录清单', async () => {
    const backend = fakeBackend()
    const env = fakeEnv()
    useSessionSidebarUi.setState({ collapsed: { 'dir:/w': true } })
    const actions = createSidebarActions(backend, env)
    await actions.newChat()
    expect(env.newSession).toHaveBeenLastCalledWith(null)
    await actions.newCodingIn('/w')
    expect(env.newSession).toHaveBeenLastCalledWith('/w')
    // 收着就收着:新会话由列表那一头的 live 规则摊出来,不靠把整组撑开。
    expect(useSessionSidebarUi.getState().collapsed['dir:/w']).toBe(true)
    expect(backend.refreshDirs).toHaveBeenCalledTimes(1)
  })

  it('在某目录开项目:走同一个建会话入口、带上项目这一种,展开「项目」那一节,建成后重拉目录清单', async () => {
    const backend = fakeBackend()
    const env = fakeEnv()
    useSessionSidebarUi.setState({ collapsed: { 'coding:projects': true } })
    await createSidebarActions(backend, env).newProjectIn('/w')
    expect(env.newSession).toHaveBeenLastCalledWith('/w', { sessionKind: 'project' })
    expect(useSessionSidebarUi.getState().collapsed['coding:projects']).toBeUndefined()
    expect(backend.refreshDirs).toHaveBeenCalledTimes(1)
  })

  it('新建没成(单飞闸挡住 / 后端拒了):不重拉清单', async () => {
    const backend = fakeBackend()
    const env = fakeEnv({ newSession: vi.fn(async (): Promise<string | undefined> => undefined) })
    await createSidebarActions(backend, env).newCodingIn('/w')
    expect(backend.refreshDirs).not.toHaveBeenCalled()
  })

  it('添加目录:系统对话框挑到了就加进当前空间;取消 / 没有对话框什么都不做', async () => {
    const backend = fakeBackend()
    await createSidebarActions(backend, fakeEnv()).pickAndAddDir('default')
    expect(backend.addDir).toHaveBeenCalledWith('default', '/picked')
    const quiet = fakeBackend()
    await createSidebarActions(quiet, fakeEnv({ pickDirectory: vi.fn(async (): Promise<PickDirectoryOutcome> => ({ kind: 'canceled' })) })).pickAndAddDir('default')
    await createSidebarActions(quiet, fakeEnv({ pickDirectory: vi.fn(async (): Promise<PickDirectoryOutcome> => ({ kind: 'unavailable' })) })).pickAndAddDir('default')
    expect(quiet.addDir).not.toHaveBeenCalled()
  })

  it('加目录被拒(敏感区):通知说人话', async () => {
    const backend = fakeBackend()
    backend.addDir.mockResolvedValueOnce({ ok: false, code: 'DIR_SENSITIVE', message: 'DIR_SENSITIVE raw' })
    const env = fakeEnv()
    expect(await createSidebarActions(backend, env).addDir('default', '/Users/me/.ssh')).toBe(false)
    expect(env.notify.mock.calls[0][0].body).toBe(zh['sessionSidebar.error.dirSensitive'])
  })

  it('移除目录:调 removeDir;没码的失败说原话', async () => {
    const backend = fakeBackend()
    backend.removeDir.mockResolvedValueOnce({ ok: false, code: null, message: '连不上后端' })
    const env = fakeEnv()
    await createSidebarActions(backend, env).removeDir('default', '/w')
    expect(backend.removeDir).toHaveBeenCalledWith('default', '/w')
    expect(env.notify.mock.calls[0][0].body).toBe('连不上后端')
  })
})
