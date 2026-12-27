import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { SessionCard, SessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { TaskContract, TaskRow } from '@onething/contract/task'
import type { WorkspaceContract } from '@onething/contract/workspace'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextRecordListener, NextSignalListener, NextStream } from './next-stream'
import { NextSessionSidebar, foldSidebarCard, normalizeDirPath, sidebarCardOf, threadDoingOf, threadRowOf, threadStatusOf } from './session-sidebar-next'


function raw(id: string, patch: Partial<SessionCard> = {}): SessionCard {
  return {
    id,
    kind: 'chat',
    spaceId: 'default',
    title: id,
    workdir: null,
    parentSessionId: null,
    ordinal: null,
    channel: null,
    providerId: null,
    modelId: null,
    pinned: false,
    archived: false,
    deleted: false,
    createdAt: 100,
    updatedAt: 200,
    lastSeq: 5,
    ...patch,
  }
}

const rec = (seq: number, type: string, data: Record<string, unknown> = {}, time = 1000 + seq): SealedSessionRecord =>
  ({ seq, time, type, data }) as SealedSessionRecord

class FakeStream {
  records = new Set<NextRecordListener>()
  signals = new Map<string, Set<NextSignalListener>>()
  readies = new Set<(info: { first: boolean }) => void>()
  onRecord(listener: NextRecordListener) {
    this.records.add(listener)
    return () => this.records.delete(listener)
  }
  onSignal(name: string, listener: NextSignalListener) {
    const set = this.signals.get(name) ?? new Set()
    set.add(listener)
    this.signals.set(name, set)
    return () => set.delete(listener)
  }
  onReady(listener: (info: { first: boolean }) => void) {
    this.readies.add(listener)
    return () => this.readies.delete(listener)
  }
  push(sessionId: string, record: SealedSessionRecord) {
    for (const listener of this.records) listener(sessionId, record)
  }
  signal(name: string, payload: unknown) {
    for (const listener of this.signals.get(name) ?? []) listener(payload)
  }
  ready(first: boolean) {
    for (const listener of this.readies) listener({ first })
  }
}

function taskRow(id: string, patch: Partial<TaskRow> = {}): TaskRow {
  return { id, parentId: 'p', sessionId: id, branchId: null, spaceId: 'default', program: 'session', label: id, state: 'sleeping', waitingOn: null, doing: null, end: null, startedAt: 0, endedAt: null, output: null, ...patch }
}

function setup(pages: SessionCard[][], options: { boards?: Record<string, TaskRow[]> } = {}) {
  const stream = new FakeStream()
  const idles: Array<() => void> = []
  const list = vi.fn(async (input: { cursor?: string }) => {
    const index = input.cursor === undefined ? 0 : Number(input.cursor)
    return { items: pages[index] ?? [], nextCursor: index + 1 < pages.length ? String(index + 1) : null }
  })
  const session = {
    queries: { list },
    commands: {
      rename: vi.fn(async ({ title }: { title: string }) => ({ title })),
      pin: vi.fn(async ({ pinned }: { pinned: boolean }) => ({ pinned })),
      archive: vi.fn(async ({ archived }: { archived: boolean }) => ({ archived })),
      delete: vi.fn(async () => ({ deleted: true, aborted: false })),
      configure: vi.fn(async () => ({ settingRows: [] })),
    },
  }
  const codingDirs = vi.fn(async ({ spaceId }: { spaceId?: string }) => ({
    items: [{ path: `/${spaceId}/dir/`, addedAt: null, sessions: 1, activeAt: 1 }],
  }))
  const workspace = {
    queries: { codingDirs },
    commands: {
      addCodingDir: vi.fn(async ({ path }: { path: string }) => ({ items: [{ path, addedAt: 9, sessions: 0, activeAt: 9 }] })),
      removeCodingDir: vi.fn(async () => ({ items: [] })),
    },
  }
  const board = vi.fn(async ({ parentId }: { parentId: string }) => ({ items: options.boards?.[parentId] ?? [] }))
  const task = { queries: { list: board } }
  const sidebar = new NextSessionSidebar({
    session: async () => session as unknown as ContractClient<SessionContract>,
    workspace: async () => workspace as unknown as ContractClient<WorkspaceContract>,
    task: async () => task as unknown as ContractClient<TaskContract>,
    stream: () => stream as unknown as NextStream,
    idle: (run) => idles.push(run),
    refetchWindowMs: 10,
    dirsWindowMs: 5,
  })
  const flushIdle = async () => {
    while (idles.length > 0) {
      idles.shift()?.()
      await vi.waitFor(() => undefined)
      await Promise.resolve()
    }
  }
  return { sidebar, stream, list, session, workspace, codingDirs, board, flushIdle, state: () => sidebar.store.getState() }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('纯函数', () => {
  it('normalizeDirPath:去重复 /、. 段与结尾 /,.. 往上收;不是绝对路径的原样', () => {
    expect(normalizeDirPath('/a//b/./c/')).toBe('/a/b/c')
    expect(normalizeDirPath('/a/b/../c')).toBe('/a/c')
    expect(normalizeDirPath('/')).toBe('/')
    expect(normalizeDirPath(' rel/x ')).toBe('rel/x')
  })

  it('sidebarCardOf:工作目录归一、父项目、渠道', () => {
    const card = sidebarCardOf(raw('t', { kind: 'coding', workdir: '/w/x/', parentSessionId: 'p', channel: { id: 'wx', peer: { kind: 'user', id: 'u' } } }))
    expect(card).toMatchObject({ workdir: '/w/x', parentId: 'p', channel: true, lastSeq: 5 })
  })

  it('foldSidebarCard 用契约 fold:改名 / 置顶 / 归档 / 换目录各改那一格,最近活动 = 记录时刻,seq 记下', () => {
    const base = sidebarCardOf(raw('a', { kind: 'coding', workdir: '/w' }))
    expect(foldSidebarCard(base, 'a', rec(6, 'session/renamed', { title: '新名字', by: 'user' }))).toMatchObject({ title: '新名字', lastSeq: 6, updatedAt: 1006 })
    expect(foldSidebarCard(base, 'a', rec(6, 'session/pinned', { pinned: true })).pinned).toBe(true)
    expect(foldSidebarCard(base, 'a', rec(6, 'session/archived', { archived: true })).archived).toBe(true)
    expect(foldSidebarCard(base, 'a', rec(6, 'session/configured', { set: { workdir: '/v/' }, by: 'user' })).workdir).toBe('/v')
  })

  it('列表图标读「最后跑过一轮」的服务商：lastProviderId 优先，run/start 当场更新', () => {
    const card = sidebarCardOf(raw('t', { providerId: 'openai', modelId: 'gpt', lastProviderId: 'deepseek', lastModelId: 'deepseek-chat' }))
    expect(card.providerId).toBe('deepseek')

    const folded = foldSidebarCard(sidebarCardOf(raw('a')), 'a', rec(6, 'run/start', {
      runId: 'r1', branchId: 'main', userMessageId: 'u1', providerId: 'claude', modelId: 'claude-sonnet',
      origin: { sessionId: 'a', messageId: 'u1' }, environment: { blocks: [] },
    }))
    expect(folded.providerId).toBe('claude')
    expect(folded.modelId).toBe('claude-sonnet')
  })

  it('foldSidebarCard 从 session/created 折出一张新卡', () => {
    const created = foldSidebarCard(undefined, 'n', rec(1, 'session/created', { kind: 'coding', spaceId: 'default', workdir: '/w', title: '新' }, 500))
    expect(created).toMatchObject({ id: 'n', kind: 'coding', workdir: '/w', title: '新', createdAt: 500, lastSeq: 1 })
  })
})

describe('取:第一页先上,其余页空闲时补', () => {
  it('第一页回来就 ready,补完 complete;卡片按 id 落进表里', async () => {
    const { sidebar, flushIdle, state, list } = setup([[raw('a'), raw('b')], [raw('c')]])
    sidebar.start()
    await vi.waitFor(() => expect(state().phase).toBe('ready'))
    expect([...state().cards.keys()]).toEqual(['a', 'b'])
    expect(state().complete).toBe(false)
    await flushIdle()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    expect([...state().cards.keys()].sort()).toEqual(['a', 'b', 'c'])
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('start 幂等', async () => {
    const { sidebar, list, state } = setup([[raw('a')]])
    sidebar.start()
    sidebar.start()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('取失败:记下原话,还停在首载(不当成「一条都没有」)', async () => {
    const { sidebar, list, state } = setup([[raw('a')]])
    list.mockRejectedValueOnce(new Error('连不上后端'))
    sidebar.start()
    await vi.waitFor(() => expect(state().error).toBe('连不上后端'))
    expect(state().phase).toBe('initial')
  })
})

describe('跟:账本记录按 seq 折进卡片', () => {
  async function started() {
    const ctx = setup([[raw('a', { lastSeq: 5 }), raw('p', { kind: 'project', workdir: '/w' })]], { boards: { p: [taskRow('t1', { state: 'running' })] } })
    ctx.sidebar.start()
    await vi.waitFor(() => expect(ctx.state().complete).toBe(true))
    return ctx
  }

  it('接上的记录就地折(不整表重拉);不大于 lastSeq 的丢掉', async () => {
    const { stream, state, list } = await started()
    stream.push('a', rec(6, 'session/renamed', { title: '改过', by: 'user' }))
    expect(state().cards.get('a')?.title).toBe('改过')
    stream.push('a', rec(6, 'session/renamed', { title: '旧的重放', by: 'user' }))
    expect(state().cards.get('a')?.title).toBe('改过')
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('跳号:照折,并在合并窗里整表重拉一次', async () => {
    const { stream, list } = await started()
    stream.push('a', rec(9, 'session/pinned', { pinned: true }))
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('session/created 就地折出新卡;拉齐之后不认识的别种记录整表重拉', async () => {
    const { stream, state, list } = await started()
    stream.push('n', rec(1, 'session/created', { kind: 'chat', spaceId: 'default' }))
    expect(state().cards.has('n')).toBe(true)
    stream.push('ghost', rec(3, 'message/user', {}))
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('session/deleted 摘卡;删的是线程就把它从项目的状态表里拿掉', async () => {
    const { stream, state } = await started()
    await vi.waitFor(() => expect(state().threads.get('p')?.get('t1')?.status).toBe('running'))
    stream.push('t1', rec(1, 'session/created', { kind: 'coding', spaceId: 'default', workdir: '/w', parentSessionId: 'p' }))
    stream.push('t1', rec(2, 'session/deleted', {}))
    expect(state().cards.has('t1')).toBe(false)
    expect(state().threads.get('p')?.has('t1')).toBe(false)
    stream.push('a', rec(6, 'session/deleted', {}))
    expect(state().cards.has('a')).toBe(false)
  })
})

describe('线程状态', () => {
  it('每个项目问一次进程表的直接子进程,只留会话(调用不算);线程账本里跑起来 / 收场 / 退出这类记录在合并窗里重拉那个项目;别的记录不重拉', async () => {
    const rows = [taskRow('t1', { state: 'running' }), taskRow('p#1', { program: 'call', sessionId: 'p' })]
    const { sidebar, stream, state, board } = setup([[raw('p', { kind: 'project', workdir: '/w' }), raw('t1', { kind: 'coding', parentSessionId: 'p', ordinal: 1, title: '线程甲', lastSeq: 3 })]], { boards: { p: rows } })
    sidebar.start()
    await vi.waitFor(() => expect(state().threads.get('p')?.get('t1')).toMatchObject({ status: 'running', ordinal: 1, title: '线程甲' }))
    expect(state().threads.get('p')?.has('p#1')).toBe(false)
    expect(board).toHaveBeenCalledWith({ parentId: 'p' })
    expect(board).toHaveBeenCalledTimes(1)
    rows[0] = taskRow('t1', { state: 'ended', end: { outcome: 'completed', code: 0, summary: '改好了' }, endedAt: 50 })
    stream.push('t1', rec(4, 'session/exited', { ok: true, summary: '改好了', by: 'agent' }))
    await vi.waitFor(() => expect(state().threads.get('p')?.get('t1')).toMatchObject({ status: 'completed', summary: '改好了', since: 50 }))
    expect(board).toHaveBeenCalledTimes(2)
    stream.push('t1', rec(5, 'session/pinned', { pinned: true }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(board).toHaveBeenCalledTimes(2)
  })

  it('编程会话有了线程就问它的线程,没有线程的不问;新开第一个线程也问得到;会话删了它那份一起拿掉', async () => {
    const boards = { s: [taskRow('t1', { parentId: 's', state: 'waiting' })], lone: [taskRow('t9', { parentId: 'lone', state: 'running' })] }
    const { sidebar, stream, state, board } = setup([[raw('s', { kind: 'coding', workdir: '/w' }), raw('t1', { kind: 'coding', parentSessionId: 's', ordinal: 1 }), raw('lone', { kind: 'coding', workdir: '/w' })]], { boards })
    sidebar.start()
    await vi.waitFor(() => expect(state().threads.get('s')?.get('t1')?.status).toBe('waiting-approval'))
    expect(board).toHaveBeenCalledTimes(1)
    stream.push('t9', rec(1, 'session/created', { kind: 'coding', spaceId: 'default', workdir: '/w', parentSessionId: 'lone', ordinal: 1 }))
    await vi.waitFor(() => expect(state().threads.get('lone')?.get('t9')?.status).toBe('running'))
    stream.push('s', rec(6, 'session/deleted', {}))
    expect(state().threads.has('s')).toBe(false)
  })

  it('进程表一行换成壳的状态:在跑 / 在等 / 退出成功 = 完成 / 退出没成 = 卡住 / 睡着且上一轮失败 = 失败 / 别的睡着 = 空闲', () => {
    expect(threadStatusOf(taskRow('t', { state: 'running' }))).toBe('running')
    expect(threadStatusOf(taskRow('t', { state: 'waiting', waitingOn: { kind: 'permission', label: '写文件', since: 1 } }))).toBe('waiting-approval')
    expect(threadRowOf(taskRow('t', { state: 'waiting', end: { outcome: 'completed', code: null, summary: null }, waitingOn: { kind: 'person', label: '等你说话', since: 1 } }), undefined)).toMatchObject({ status: 'blocked', reason: '等你说话', wants: null })
    expect(threadStatusOf(taskRow('t', { state: 'ended', end: { outcome: 'completed', code: 0, summary: null } }))).toBe('completed')
    expect(threadStatusOf(taskRow('t', { state: 'ended', end: { outcome: 'failed', code: 1, summary: '缺钥匙' } }))).toBe('blocked')
    expect(threadStatusOf(taskRow('t', { state: 'sleeping', end: { outcome: 'failed', code: null, summary: null } }))).toBe('failed')
    expect(threadStatusOf(taskRow('t', { state: 'sleeping', end: { outcome: 'completed', code: null, summary: null } }))).toBe('idle')
  })

  it('threadRowOf:卡住时原因是退出摘要,完成时摘要是退出摘要,起始时刻是退出时刻;编号与标题照卡片', () => {
    const card = sidebarCardOf(raw('t', { kind: 'coding', ordinal: 2, title: '线程乙' }))
    expect(threadRowOf(taskRow('t', { state: 'ended', end: { outcome: 'failed', code: 1, summary: '缺钥匙' }, endedAt: 9 }), card)).toEqual({
      id: 't', ordinal: 2, title: '线程乙', status: 'blocked', doing: null, wants: null, reason: '缺钥匙', summary: null, since: 9, ending: { outcome: 'failed', runId: null, fault: null },
    })
    expect(threadRowOf(taskRow('t', { state: 'running' }), undefined)).toEqual({ id: 't', ordinal: 0, title: null, status: 'running', doing: null, wants: null, reason: null, summary: null, since: null, ending: null })
  })

  it('threadRowOf:睡着的带上一轮怎么收场;出错的归好类、带恢复时间', () => {
    const end = { outcome: 'failed' as const, code: null, summary: 'opencode 返回 429:usage limit reached (resets in 1h)', run: { id: 'r1', providerId: 'opencode', time: 1_200_000 } }
    expect(threadRowOf(taskRow('t', { state: 'sleeping', end }), undefined)).toMatchObject({ status: 'failed', ending: { outcome: 'failed', runId: 'r1', fault: { kind: 'quota', providerId: 'opencode', resetsAt: 1_200_000 + 61 * 60_000 } } })
    expect(threadRowOf(taskRow('t', { state: 'sleeping', end: { outcome: 'completed', code: null, summary: null } }), undefined).ending).toEqual({ outcome: 'completed', runId: null, fault: null })
  })
})

describe('线程此刻在做什么、等什么、为什么出错', () => {
  it('进程表那句原话拆成结构;认不出的不编', () => {
    expect(threadDoingOf('模型在回答')).toEqual({ kind: 'answering' })
    expect(threadDoingOf('第 3 次工具调用:bash npm test')).toEqual({ kind: 'tool', tool: 'bash', detail: 'npm test' })
    expect(threadDoingOf('第 1 次工具调用:todo')).toEqual({ kind: 'tool', tool: 'todo', detail: null })
    expect(threadDoingOf('别的话')).toBeNull()
    expect(threadDoingOf(null)).toBeNull()
  })

  it('等同意写它想做的事;失败写报错', () => {
    expect(threadRowOf(taskRow('t', { state: 'waiting', doing: '模型在回答', waitingOn: { kind: 'permission', label: '等你批准:删除 a.ts', since: 1 } }), undefined)).toMatchObject({ wants: '删除 a.ts', doing: null })
    expect(threadRowOf(taskRow('t', { end: { outcome: 'failed', code: null, summary: '连不上' } }), undefined)).toMatchObject({ status: 'failed', reason: '连不上' })
  })

  it('线程每开始一次工具调用,那一行就地换字,不重拉看板', async () => {
    const { sidebar, stream, state, board } = setup([[raw('p', { kind: 'project' }), raw('t1', { kind: 'coding', parentSessionId: 'p', ordinal: 1, lastSeq: 3 })]], {
      boards: { p: [taskRow('t1', { state: 'running', doing: '模型在回答' })] },
    })
    sidebar.start()
    await vi.waitFor(() => expect(state().threads.get('p')?.get('t1')?.doing).toEqual({ kind: 'answering' }))
    stream.push('t1', rec(4, 'toolCall/call', { runId: 'r', requestIndex: 0, id: 'c', toolId: 'bash', args: { command: 'npm  test' } }))
    expect(state().threads.get('p')?.get('t1')?.doing).toEqual({ kind: 'tool', tool: 'bash', detail: 'npm test' })
    expect(board).toHaveBeenCalledTimes(1)
  })
})

describe('目录清单', () => {
  it('watchSpace 问那个空间的清单(路径归一);换空间先清掉旧空间那一份', async () => {
    const { sidebar, state, codingDirs } = setup([[]])
    sidebar.watchSpace('default')
    await vi.waitFor(() => expect(state().dirs?.items[0]?.path).toBe('/default/dir'))
    sidebar.watchSpace('other')
    expect(state().dirs).toBeNull()
    await vi.waitFor(() => expect(state().dirs?.spaceId).toBe('other'))
    expect(codingDirs).toHaveBeenCalledTimes(2)
  })

  it('编程会话的建 / 换目录这类记录让清单在合并窗里重拉一次', async () => {
    const { sidebar, stream, state, codingDirs } = setup([[raw('c', { kind: 'coding', workdir: '/w' })]])
    sidebar.watchSpace('default')
    sidebar.start()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    await vi.waitFor(() => expect(codingDirs).toHaveBeenCalledTimes(1))
    stream.push('c', rec(6, 'session/configured', { set: { workdir: '/v' }, by: 'user' }))
    stream.push('n', rec(1, 'session/created', { kind: 'coding', spaceId: 'default', workdir: '/z' }))
    await vi.waitFor(() => expect(codingDirs).toHaveBeenCalledTimes(2))
  })

  it('addDir 答的整份清单直接落;移除同理', async () => {
    const { sidebar, state } = setup([[]])
    sidebar.watchSpace('default')
    await vi.waitFor(() => expect(state().dirs).not.toBeNull())
    expect(await sidebar.addDir('default', '/x/y')).toEqual({ ok: true })
    expect(state().dirs?.items.map((d) => d.path)).toEqual(['/x/y'])
    expect(await sidebar.removeDir('default', '/x/y')).toEqual({ ok: true })
    expect(state().dirs?.items).toEqual([])
  })
})

describe('写路', () => {
  it('成了就地改那一格', async () => {
    const { sidebar, state } = setup([[raw('a', { kind: 'coding', workdir: '/w' })]])
    sidebar.start()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    await sidebar.rename('a', '名')
    await sidebar.setPinned('a', true)
    await sidebar.setWorkdir('a', '/v/')
    expect(state().cards.get('a')).toMatchObject({ title: '名', pinned: true, workdir: '/v' })
    await sidebar.setArchived('a', true)
    expect(state().cards.get('a')?.archived).toBe(true)
    await sidebar.remove('a')
    expect(state().cards.has('a')).toBe(false)
  })

  it('删带线程的会话:先删后端列出的线程,再删它自己', async () => {
    const { sidebar, session, state } = setup([[raw('s', { kind: 'coding', workdir: '/w' }), raw('t1', { kind: 'coding', parentSessionId: 's', ordinal: 1 })]])
    sidebar.start()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    session.commands.delete.mockRejectedValueOnce(new ContractError('SESSION_HAS_CHILDREN', '还有线程', { threads: ['t1', 't2'] }))
    expect(await sidebar.remove('s')).toEqual({ ok: true })
    expect(session.commands.delete.mock.calls.map((args: unknown[]) => args[0])).toEqual([{ sessionId: 's' }, { sessionId: 't1' }, { sessionId: 't2' }, { sessionId: 's' }])
    expect(state().cards.size).toBe(0)
  })

  it('没成交回后端的码与原话(返回值,不抛)', async () => {
    const { sidebar, session } = setup([[]])
    session.commands.configure.mockRejectedValueOnce(new ContractError('SESSION_RUNNING', '有轮在跑'))
    expect(await sidebar.setWorkdir('a', '/v')).toEqual({ ok: false, code: 'SESSION_RUNNING', message: '有轮在跑' })
    session.commands.rename.mockRejectedValueOnce(new Error('连不上后端'))
    expect(await sidebar.rename('a', 'x')).toEqual({ ok: false, code: null, message: '连不上后端' })
  })
})

describe('补齐:流断过又接上', () => {
  it('整表重拉;重拉期间推来的删除算数,不被页捡回来', async () => {
    const { sidebar, stream, state, list } = setup([[raw('a'), raw('b')]])
    sidebar.start()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    let release: () => void = () => undefined
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ items: [raw('a'), raw('b')], nextCursor: null })
        }),
    )
    stream.ready(false)
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    stream.push('b', rec(6, 'session/deleted', {}))
    release()
    await vi.waitFor(() => expect(list.mock.results[1]?.value).toBeDefined())
    await vi.waitFor(() => expect(state().cards.has('a')).toBe(true))
    expect(state().cards.has('b')).toBe(false)
  })

  it('第一次 ready 不重拉', async () => {
    const { sidebar, stream, state, list } = setup([[raw('a')]])
    sidebar.start()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    stream.ready(true)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('dispose 之后不再收推送', async () => {
    const { sidebar, stream, state } = setup([[raw('a', { lastSeq: 5 })]])
    sidebar.start()
    await vi.waitFor(() => expect(state().complete).toBe(true))
    sidebar.dispose()
    stream.push('a', rec(6, 'session/renamed', { title: 'x', by: 'user' }))
    expect(state().cards.get('a')?.title).toBe('a')
  })
})
