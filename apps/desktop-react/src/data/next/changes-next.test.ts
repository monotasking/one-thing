import type { ContractClient } from '@onething/client-next/client-next-client'
import type { GitContract, GitOriginal, GitStatus, GitStatusEntry } from '@onething/contract/git'
import type { WorkspaceContract } from '@onething/contract/workspace'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { useExposeStore } from '../../expose/store'
import type { SessionSummary } from '../../expose/types'
import { t } from '../../i18n'
import { settleBackendKind } from '../../platform/backend-kind'
import { fileQueryOf, refreshChangesOf, resetChangesSource, statusQuery, useChangesLive, useFileLive } from '../changes-source'
import type { SidebarCard } from '../sessions-sidebar'
import { useSessionsSource } from '../sessions-source'
import { changedFileOf, headTextOf, NextChangesBackend, sidebarSessionFor, statusViewOf, type NextChangesFeed } from './changes-next'
import { connectNext, resetNextConnection } from './next-connection'
import { nextStream, type NextReadyListener, type NextSignalListener } from './next-stream'

/**
 * 改动面接新后端(S4-d):契约 `git` 摆成改动面的旧形 —— 按会话问、只留会话工作目录那一段、行数缺席不编;两版原文是
 * `original(head)` + `workspace.read`;`git.changed` 说哪个仓旧了;读不到说人话,「不是仓库」是一种状态。组件一个字不改。
 *
 * 反证(拆掉即红,10-25 逐条试过):不按工作目录筛 →「只留那一段」红;`NOT_A_REPO` 不折成 `{ repo: false }` →「不是仓库」
 * 那条红;不换字典里那一句 →「说人话」两条红;status 不带 `refresh` →「每次都 refresh」红;重连不算旧 → `watch` 那条红;
 * `changes-source` 的 `inRepo` 不分仓 →「另一个仓的一格不动」红。
 */

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function entry(path: string, patch: Partial<GitStatusEntry> = {}): GitStatusEntry {
  return { path, from: null, staged: null, unstaged: null, conflict: null, untracked: false, submodule: false, ...patch }
}

function statusOf(patch: Partial<GitStatus> = {}): GitStatus {
  return {
    root: '/repo',
    workdir: '',
    branch: { head: 'main', oid: '0123456789abcdef', upstream: null, ahead: null, behind: null },
    entries: [entry('a.txt', { unstaged: 'modified' })],
    truncated: false,
    refreshedAt: 1,
    ...patch,
  }
}

function original(patch: Partial<GitOriginal> = {}): GitOriginal {
  return { path: 'a.txt', version: 'head', exists: true, bytes: 6, binary: false, text: 'old\n', truncated: false, ...patch }
}

function coded(code: string, message = code): Error {
  return Object.assign(new Error(message), { code })
}

/** 一台假的新后端:`git` 三条查询与 `workspace.read`,每一发都记下来;答什么由 `state` 定。 */
function fakeBackend() {
  const state = {
    status: statusOf() as GitStatus | Error,
    original: original() as GitOriginal | Error,
    read: { path: 'a.txt', bytes: 4, text: 'new\n', truncated: false } as { path: string; bytes: number; text: string; truncated: boolean } | Error,
  }
  const calls = { status: [] as unknown[], original: [] as unknown[], read: [] as unknown[] }
  const answer = <T,>(value: T | Error): T => {
    if (value instanceof Error) throw value
    return value
  }
  const git = {
    queries: {
      status: async (input: unknown) => (calls.status.push(input), answer(state.status)),
      original: async (input: unknown) => (calls.original.push(input), answer(state.original)),
      diff: async () => {
        throw new Error('改动面不问 diff')
      },
    },
  } as unknown as ContractClient<GitContract>
  const workspace = {
    queries: { read: async (input: unknown) => (calls.read.push(input), answer(state.read)) },
  } as unknown as ContractClient<WorkspaceContract>
  return { state, calls, git, workspace }
}

function fakeFeed() {
  const signals = new Map<string, Set<NextSignalListener>>()
  const readies = new Set<NextReadyListener>()
  const feed: NextChangesFeed = {
    onSignal(name, listener) {
      let set = signals.get(name)
      if (!set) {
        set = new Set()
        signals.set(name, set)
      }
      set.add(listener)
      return () => void set.delete(listener)
    },
    onReady(listener) {
      readies.add(listener)
      return () => void readies.delete(listener)
    },
  }
  return {
    feed,
    signal: (name: string, payload: unknown) => {
      for (const listener of [...(signals.get(name) ?? [])]) listener(payload)
    },
    ready: (first: boolean) => {
      for (const listener of [...readies]) listener({ first })
    },
    listeners: () => readies.size + [...signals.values()].reduce((sum, set) => sum + set.size, 0),
  }
}

function setup(sessionFor: (workdir: string) => string | undefined = () => 's1') {
  const backend = fakeBackend()
  const feed = fakeFeed()
  const changes = new NextChangesBackend({
    git: async () => backend.git,
    workspace: async () => backend.workspace,
    stream: () => feed.feed,
    sessionFor: async (workdir) => sessionFor(workdir),
  })
  return { ...backend, feed, changes }
}

describe('status:契约摆成改动面那一份', () => {
  it('一行的状态:冲突 / 没跟踪优先,否则先暂存区再工作区;改名带 oldPath;staged / unstaged 是两侧的事实', () => {
    expect(changedFileOf(entry('m', { unstaged: 'modified' }))).toEqual({ path: 'm', status: 'modified', staged: false, unstaged: true })
    expect(changedFileOf(entry('a', { staged: 'added', unstaged: 'modified' }))).toEqual({ path: 'a', status: 'added', staged: true, unstaged: true })
    expect(changedFileOf(entry('r', { staged: 'renamed', from: 'old' }))).toEqual({ path: 'r', status: 'renamed', staged: true, unstaged: false, oldPath: 'old' })
    expect(changedFileOf(entry('u', { untracked: true }))).toEqual({ path: 'u', status: 'untracked', staged: false, unstaged: true })
    expect(changedFileOf(entry('x', { conflict: 'both-modified' }))).toEqual({ path: 'x', status: 'conflicted', staged: true, unstaged: true })
    expect(changedFileOf(entry('d', { unstaged: 'deleted' })).status).toBe('deleted')
    expect(changedFileOf(entry('t', { staged: 'typechange' })).status).toBe('typechange')
  })

  it('只留会话工作目录那一段(scope 照实交);分支与短 sha;行数与合计缺席(新契约没有,不编)', () => {
    const view = statusViewOf(statusOf({
      workdir: 'pkg',
      entries: [entry('pkg/a.ts', { unstaged: 'modified' }), entry('pkg', { untracked: true }), entry('pkgx/b.ts', { unstaged: 'modified' }), entry('top.md', { unstaged: 'modified' })],
    }))
    expect(view).toEqual({
      repo: true,
      root: '/repo',
      scope: 'pkg',
      branch: 'main',
      head: '0123456',
      files: [
        { path: 'pkg/a.ts', status: 'modified', staged: false, unstaged: true },
        { path: 'pkg', status: 'untracked', staged: false, unstaged: true },
      ],
    })
    expect(statusViewOf(statusOf({ branch: { head: null, oid: null, upstream: null, ahead: null, behind: null }, entries: [] }))).toEqual({
      repo: true, root: '/repo', scope: '', files: [],
    })
  })

  it('按这个工作目录的会话问、每次都 refresh;「不是仓库」答 { repo: false }(一种状态,不是失败)', async () => {
    const { changes, calls, state } = setup((workdir) => (workdir === '/repo' ? 's1' : undefined))
    expect(await changes.status('/repo')).toMatchObject({ repo: true, files: [{ path: 'a.txt' }] })
    expect(calls.status).toEqual([{ sessionId: 's1', refresh: true }])
    state.status = coded('NOT_A_REPO', '工作目录 /repo 不在任何 git 仓库里')
    expect(await changes.status('/repo')).toEqual({ repo: false })
  })

  it('读不到说人话:没有 git / 工作目录不在了 / 没有用这个目录的会话 换成字典里那一句;git 自己报的错照原话', async () => {
    const { changes, calls, state } = setup((workdir) => (workdir === '/repo' ? 's1' : undefined))
    state.status = coded('GIT_UNAVAILABLE', '这台机器没有能用的 git:PATH 里找不到 git')
    await expect(changes.status('/repo')).rejects.toThrow(t('diff.gitUnavailable'))
    state.status = coded('WORKDIR_NOT_FOUND')
    await expect(changes.status('/repo')).rejects.toThrow(t('diff.workdirGone'))
    state.status = coded('GIT_FAILED', 'fatal: detected dubious ownership in repository')
    await expect(changes.status('/repo')).rejects.toThrow('fatal: detected dubious ownership in repository')
    const before = calls.status.length
    await expect(changes.status('/elsewhere')).rejects.toThrow(t('diff.noSession'))
    expect(calls.status.length).toBe(before)
  })
})

describe('file:两版原文', () => {
  it('上一次提交那一版是 original(head),盘上那一版按相对会话工作目录的路径 workspace.read', async () => {
    const { changes, calls, state } = setup()
    state.status = statusOf({ workdir: 'pkg', entries: [entry('pkg/a.txt', { unstaged: 'modified' })] })
    await changes.status('/repo/pkg')
    expect(await changes.file('/repo/pkg', 'pkg/a.txt')).toEqual({
      path: 'pkg/a.txt',
      head: { text: 'old\n', binary: false, truncated: false, bytes: 6 },
      work: { text: 'new\n', binary: false, truncated: false, bytes: 4 },
    })
    expect(calls.original).toEqual([{ sessionId: 's1', path: 'pkg/a.txt', version: 'head' }])
    expect(calls.read).toEqual([{ sessionId: 's1', path: 'a.txt' }])
  })

  it('新文件(那一版里没有)head 是 null;删掉的(盘上没有)work 是 null;二进制只交 binary;截断截在最后一个完整的行上', async () => {
    const { changes, state } = setup()
    state.original = original({ exists: false, bytes: 0, text: null })
    expect((await changes.file('/repo', 'a.txt')).head).toBeNull()
    state.original = original()
    state.read = coded('FILE_NOT_FOUND')
    expect((await changes.file('/repo', 'a.txt')).work).toBeNull()
    state.read = coded('NOT_TEXT')
    expect((await changes.file('/repo', 'a.txt')).work).toMatchObject({ binary: true, text: '' })
    expect(headTextOf(original({ binary: true, text: null, bytes: 900 }))).toEqual({ text: '', binary: true, truncated: false, bytes: 900 })
    expect(headTextOf(original({ text: 'one\ntwo\nthr', truncated: true, bytes: 99 }))).toEqual({ text: 'one\ntwo\n', binary: false, truncated: true, bytes: 99 })
    state.read = coded('GIT_UNAVAILABLE')
    await expect(changes.file('/repo', 'a.txt')).rejects.toThrow(t('diff.gitUnavailable'))
  })
})

describe('watch:什么时候旧了', () => {
  it('git.changed 说哪个仓旧了;流断过又接上说全都可能旧了(第一次接上不算);形状不对的信号当没看见;退订收干净', () => {
    const { changes, feed } = setup()
    const stale: Array<string | null> = []
    const off = changes.watch((root) => stale.push(root))
    feed.signal('git.changed', { sessionId: 's1', root: '/repo' })
    feed.signal('git.changed', { sessionId: 's1' })
    feed.ready(true)
    feed.ready(false)
    expect(stale).toEqual(['/repo', null])
    off()
    expect(feed.listeners()).toBe(0)
  })
})

describe('sidebarSessionFor:会话列表第一页里没有这个目录时,到新会话列表的全表里找', () => {
  const card = (id: string, workdir: string | null) => ({ id, workdir }) as SidebarCard

  it('交出工作目录就是这个目录的那条会话', () => {
    const cards = new Map([
      ['c1', card('c1', null)],
      ['c2', card('c2', '/repo/b')],
      ['c3', card('c3', '/repo/a')],
    ])
    expect(sidebarSessionFor(cards, '/repo/a')).toBe('c3')
  })

  it('没有用这个目录的会话、或新会话列表还没起来时答 undefined', () => {
    expect(sidebarSessionFor(new Map([['c1', card('c1', '/repo/b')]]), '/repo/a')).toBeUndefined()
    expect(sidebarSessionFor(undefined, '/repo/a')).toBeUndefined()
  })
})

describe('changes-source 在新后端下(组件不改)', () => {
  afterEach(() => {
    cleanup()
    resetChangesSource()
    settleBackendKind('legacy')
  })

  afterAll(() => {
    nextStream().close()
    resetNextConnection()
  })

  it('面板到场按会话问 status;git.changed 只让那个仓的在场那几格重问(另一个仓的一格不动);整文件视图读得到两版原文', async () => {
    const encoder = new TextEncoder()
    let pushFrame: ((frame: unknown) => void) | undefined
    const hits: string[] = []
    const answers: Record<string, unknown> = {
      'git/status': statusOf({ root: '/repo/a', entries: [entry('a.txt', { unstaged: 'modified' })] }),
      'git/original': original(),
      'workspace/read': { path: 'a.txt', bytes: 4, text: 'new\n', truncated: false },
    }
    const fetch: typeof globalThis.fetch = async (url) => {
      const path = String(url).replace(/^.*\/api\//, '')
      hits.push(path)
      if (path.startsWith('stream')) {
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => {
            pushFrame = (frame) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`))
            pushFrame({ kind: 'ready', pid: 1 })
          },
        })
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      return new Response(JSON.stringify(answers[path] ?? null), { status: 200 })
    }
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch, follow: null })
    settleBackendKind('next')
    useSessionsSource.setState({ sessions: [{ id: 's1', projectId: '/repo/a' } as SessionSummary] })
    useExposeStore.setState({ envSessionId: 's1' })

    renderHook(() => {
      useChangesLive('/repo/a')
      useFileLive('/repo/a', 'a.txt')
    })
    await waitFor(() => expect(statusQuery.get('/repo/a').get().data).toMatchObject({ repo: true, root: '/repo/a', files: [{ path: 'a.txt', status: 'modified' }] }))
    await waitFor(() => expect(fileQueryOf('/repo/a', 'a.txt').get().data).toMatchObject({ head: { text: 'old\n' }, work: { text: 'new\n' } }))
    await waitFor(() => expect(pushFrame).toBeDefined())
    const statusCalls = () => hits.filter((path) => path === 'git/status').length
    const fileCalls = () => hits.filter((path) => path === 'git/original').length
    const before = { status: statusCalls(), file: fileCalls() }

    answers['git/status'] = statusOf({ root: '/repo/a', entries: [] })
    act(() => pushFrame!({ kind: 'signal', name: 'git.changed', payload: { sessionId: 'other', root: '/repo/b' } }))
    await tick()
    expect({ status: statusCalls(), file: fileCalls() }).toEqual(before)

    act(() => pushFrame!({ kind: 'signal', name: 'git.changed', payload: { sessionId: 's1', root: '/repo/a' } }))
    await waitFor(() => expect(statusQuery.get('/repo/a').get().data?.files).toEqual([]))
    await waitFor(() => expect(fileCalls()).toBe(before.file + 1))

    // 檐上那颗「重新读取」:这一发同样带 refresh(面板问的永远是此刻的盘)。
    refreshChangesOf('/repo/a')
    await waitFor(() => expect(statusCalls()).toBe(before.status + 2))
  })
})
