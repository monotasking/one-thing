import { vi } from 'vitest'
import type { Mock } from 'vitest'
import type { GitBackend, GitLogRequest } from '../../../data/git-backend'
import type { GitChanges, GitCommitRow, GitRef, GitRefs } from '../../../data/git-source'

export const REPO = '/repo/a'

export const oidOf = (n: number): string => n.toString(16).padStart(40, '0')

export function commitRow(n: number, over: Partial<GitCommitRow> = {}): GitCommitRow {
  return { oid: oidOf(n), parents: n > 1 ? [oidOf(n - 1)] : [], subject: `第 ${n} 笔`, author: n % 2 ? '林一' : '周二', authoredAt: n * 60_000, committedAt: n * 60_000, ...over }
}

export function branch(name: string, n: number, over: Partial<GitRef> = {}): GitRef {
  return { ref: `refs/heads/${name}`, name, kind: 'branch', oid: oidOf(n), upstream: null, ahead: null, behind: null, upstreamGone: false, committedAt: n * 60_000, worktree: null, merged: false, ...over }
}

export function refsOf(over: Partial<GitRefs> = {}): GitRefs {
  return {
    root: REPO,
    head: { branch: 'refs/heads/main', oid: oidOf(3) },
    main: 'refs/heads/main',
    refs: [branch('main', 3, { worktree: REPO }), branch('feature/graph', 2), branch('elsewhere', 2, { worktree: '/repo/b' })],
    truncated: false,
    ...over,
  }
}

export const changesOf = (target: string, paths: readonly string[]): GitChanges => ({
  base: oidOf(1),
  target,
  files: paths.map((path) => ({ path, from: null, change: 'modified', lines: { added: 2, deleted: 1, binary: false } })),
  truncated: false,
})

type MockedGit = { [K in keyof GitBackend]: Mock<GitBackend[K]> }

export function fakeGit(over: Partial<GitBackend> = {}): { backend: MockedGit; stale: { tell?: (root: string | null) => void } } {
  const stale: { tell?: (root: string | null) => void } = {}
  const backend: MockedGit = {
    refs: vi.fn(async () => refsOf()),
    log: vi.fn(async (_workdir: string, request: GitLogRequest) => {
      const all = [commitRow(3), commitRow(2), commitRow(1)]
      return { commits: request.search ? all.filter((one) => one.subject.includes(request.search as string)) : all, next: null }
    }),
    authors: vi.fn(async () => ['林一', '周二']),
    commit: vi.fn(async (_workdir: string, oid: string) => ({
      ...commitRow(Number.parseInt(oid, 16)),
      message: `第 ${Number.parseInt(oid, 16)} 笔\n\n说明正文`,
      messageTruncated: false,
      authorEmail: 'a@example.test',
      committer: '林一',
      containedIn: ['main'],
      containedInTruncated: false,
    })),
    changes: vi.fn(async (_workdir: string, target: string) => changesOf(target, target === 'worktree' ? [] : ['src/a.ts', 'src/deep/b.ts'])),
    patch: vi.fn(async (_workdir: string, request: { path: string }) => ({
      path: request.path,
      from: null,
      binary: false,
      truncated: false,
      hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, section: '', lines: [
        { kind: 'delete' as const, text: 'old line', oldLine: 1, newLine: null, noNewlineAtEnd: false },
        { kind: 'add' as const, text: 'new line', oldLine: null, newLine: 1, noNewlineAtEnd: false },
      ] }],
    })),
    fileAt: vi.fn(async (_workdir: string, version: string, path: string) => {
      const text = version === oidOf(1) ? `// ${path}\nold line\n` : `// ${path}\nnew line\nsecond line\n`
      return { text, binary: false, truncated: false, bytes: text.length }
    }),
    pictureAt: vi.fn(async () => 'data:image/png;base64,'),
    switchBranch: vi.fn(async (_workdir: string, ref: string) => refsOf({ head: { branch: ref, oid: oidOf(2) } })),
    createBranch: vi.fn(async (_workdir: string, made: { name: string }) =>
      refsOf({ head: { branch: `refs/heads/${made.name}`, oid: oidOf(3) }, refs: [...refsOf().refs, branch(made.name, 3)] })),
    watch: vi.fn((tell: (root: string | null) => void) => {
      stale.tell = tell
      return () => {
        stale.tell = undefined
      }
    }),
  }
  for (const [name, run] of Object.entries(over)) backend[name as keyof GitBackend].mockImplementation(run as never)
  return { backend, stale }
}
