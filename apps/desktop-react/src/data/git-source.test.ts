import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commitRow, fakeGit, oidOf, REPO } from '../content/git/__tests__/git-fixture'
import type { GitLogRequest } from './git-backend'
import {
  configureGitBackendForTest,
  GIT_WORKTREE,
  gitChangesQuery,
  gitLogQuery,
  gitRefsQuery,
  loadMoreCommits,
  LOG_FIRST_PAGE,
  NO_LOG_FILTER,
  resetGitSource,
  switchBranchMutation,
  useGitLive,
} from './git-source'

function install(over: Parameters<typeof fakeGit>[0] = {}) {
  const git = fakeGit(over)
  configureGitBackendForTest(git.backend)
  return git
}

afterEach(() => {
  resetGitSource()
  configureGitBackendForTest(undefined)
})

const longLog = (total: number) =>
  vi.fn(async (_workdir: string, request: GitLogRequest) => {
    const from = request.skip
    const end = Math.min(total, from + request.limit)
    return { commits: Array.from({ length: end - from }, (_, index) => commitRow(total - from - index)), next: end < total ? end : null }
  })

describe('git-source', () => {
  it('翻页接在后面,翻到底就不再问', async () => {
    const { backend } = install({ log: longLog(400) })
    const query = gitLogQuery(REPO, NO_LOG_FILTER)
    await query.ensure()
    expect(query.get().data?.commits).toHaveLength(LOG_FIRST_PAGE)
    loadMoreCommits(REPO, NO_LOG_FILTER)
    loadMoreCommits(REPO, NO_LOG_FILTER)
    await waitFor(() => expect(query.get().data?.commits).toHaveLength(400))
    expect(new Set(query.get().data?.commits.map((one) => one.oid)).size).toBe(400)
    expect(backend.log).toHaveBeenCalledTimes(2)
    loadMoreCommits(REPO, NO_LOG_FILTER)
    expect(backend.log).toHaveBeenCalledTimes(2)
  })

  it('筛选只把填了的几格交出去', async () => {
    const { backend } = install()
    await gitLogQuery(REPO, { ...NO_LOG_FILTER, author: '林一', path: 'src' }).ensure()
    expect(backend.log).toHaveBeenCalledWith(REPO, { author: '林一', path: 'src', skip: 0, limit: LOG_FIRST_PAGE })
  })

  it('仓库变了:引用与没提交的改动重读,已经提交的改动不重读', async () => {
    const { backend, stale } = install()
    const live = renderHook(() => {
      useGitLive(REPO)
    })
    const worktree = gitChangesQuery(REPO, { target: GIT_WORKTREE })
    const commit = gitChangesQuery(REPO, { target: oidOf(2) })
    const offs = [gitRefsQuery(REPO).subscribe(() => undefined), worktree.subscribe(() => undefined), commit.subscribe(() => undefined)]
    await Promise.all([gitRefsQuery(REPO).ensure(), worktree.ensure(), commit.ensure()])
    backend.refs.mockClear()
    backend.changes.mockClear()
    act(() => stale.tell?.(REPO))
    await waitFor(() => expect(backend.refs).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(backend.changes).toHaveBeenCalledTimes(1))
    expect(backend.changes.mock.calls[0][1]).toBe(GIT_WORKTREE)
    act(() => stale.tell?.('/another/repo'))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(backend.refs).toHaveBeenCalledTimes(1)
    for (const off of offs) off()
    live.unmount()
    expect(stale.tell).toBeUndefined()
  })

  it('切完分支,当前分支立刻是新的那条', async () => {
    install()
    await gitRefsQuery(REPO).ensure()
    await switchBranchMutation.run({ workdir: REPO, ref: 'refs/heads/feature/graph' })
    expect(gitRefsQuery(REPO).get().data?.head.branch).toBe('refs/heads/feature/graph')
  })
})
