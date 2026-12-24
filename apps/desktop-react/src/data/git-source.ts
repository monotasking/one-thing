import { useEffect } from 'react'
import { chooseBackend } from './backends'
import type { GitBackend, GitNewBranch, GitPatchRequest } from './git-backend'
import { createMutation, createQueryFamily } from './kernel'
import type { Query, QueryFamily } from './kernel'
import { NextGitBackend } from './next/git-next'
import type { GitFileText } from './changes-source'
import { filesBackend } from './files-source'
import type { GitChanges, GitCommit, GitLog, GitPatch, GitRefs } from './next/git-next'

export type { GitChangedFile, GitChanges, GitCommit, GitCommitRow, GitLog, GitPatch, GitRef, GitRefs } from './next/git-next'

export const GIT_WORKTREE = 'worktree'

export const LOG_FIRST_PAGE = 300
export const LOG_NEXT_PAGE = 700
const LOG_REQUEST_MAX = 1000

export interface GitLogFilter {
  readonly ref: string | null
  readonly search: string
  readonly author: string | null
  readonly since: number | null
  readonly path: string
}

export const NO_LOG_FILTER: GitLogFilter = { ref: null, search: '', author: null, since: null, path: '' }

export interface GitChangesAt {
  readonly target: string
  readonly from?: string
}

const nextGit = (): GitBackend => new NextGitBackend()

const injected: { backend?: GitBackend } = {}

export function configureGitBackendForTest(backend: GitBackend | undefined): void {
  injected.backend = backend
}

function gitBackend(): GitBackend {
  const backend = injected.backend ?? chooseBackend({ next: nextGit })
  if (!backend) throw new Error('git history needs the new backend')
  return backend
}

function keyOf(workdir: string, ...rest: readonly unknown[]): string {
  return JSON.stringify([workdir, ...rest])
}

function partsOf<T extends readonly unknown[]>(key: string): [string, ...T] {
  return JSON.parse(key) as [string, ...T]
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function sameLog(a: GitLog, b: GitLog): boolean {
  return a.next === b.next && a.commits.length === b.commits.length && a.commits.every((commit, index) => commit.oid === b.commits[index].oid)
}

function logRequestOf(filter: GitLogFilter) {
  return {
    ...(filter.ref ? { ref: filter.ref } : {}),
    ...(filter.search ? { search: filter.search } : {}),
    ...(filter.author ? { author: filter.author } : {}),
    ...(filter.since === null ? {} : { since: filter.since }),
    ...(filter.path ? { path: filter.path } : {}),
  }
}

async function readLog(workdir: string, filter: GitLogFilter, skip: number, wanted: number): Promise<GitLog> {
  const commits: GitLog['commits'] = []
  let next: number | null = skip
  while (next !== null && commits.length < wanted) {
    const page: GitLog = await gitBackend().log(workdir, {
      ...logRequestOf(filter),
      skip: next,
      limit: Math.min(LOG_REQUEST_MAX, wanted - commits.length),
    })
    commits.push(...page.commits)
    next = page.next
  }
  return { commits, next }
}

const refsFamily = createQueryFamily<GitRefs | null>('git.refs', (ctx) => gitBackend().refs(partsOf(ctx.key)[0]), { equals: sameJson })

const logFamily = createQueryFamily<GitLog>(
  'git.log',
  (ctx) => {
    const [workdir, filter] = partsOf<[GitLogFilter]>(ctx.key)
    return readLog(workdir, filter, 0, Math.max(ctx.previous?.commits.length ?? 0, LOG_FIRST_PAGE))
  },
  { equals: sameLog },
)

const authorsFamily = createQueryFamily<readonly string[]>('git.authors', (ctx) => gitBackend().authors(partsOf(ctx.key)[0]), { equals: sameJson })

const commitFamily = createQueryFamily<GitCommit>(
  'git.commit',
  (ctx) => {
    const [workdir, oid] = partsOf<[string]>(ctx.key)
    return gitBackend().commit(workdir, oid)
  },
  { equals: sameJson },
)

const changesFamily = createQueryFamily<GitChanges>(
  'git.changes',
  (ctx) => {
    const [workdir, target, from] = partsOf<[string, string | null]>(ctx.key)
    return gitBackend().changes(workdir, target, from ?? undefined)
  },
  { equals: sameJson },
)

const patchFamily = createQueryFamily<GitPatch>(
  'git.patch',
  (ctx) => {
    const [workdir, base, target, path, from] = partsOf<[string | null, string, string, string | null]>(ctx.key)
    return gitBackend().patch(workdir, { base, target, path, ...(from ? { from } : {}) })
  },
  { equals: sameJson },
)

const fileFamily = createQueryFamily<GitFileText | null>(
  'git.file',
  (ctx) => {
    const [workdir, version, path] = partsOf<[string, string]>(ctx.key)
    return gitBackend().fileAt(workdir, version, path)
  },
  { equals: sameJson },
)

const pictureFamily = createQueryFamily<string | null>('git.picture', (ctx) => {
  const [workdir, version, path] = partsOf<[string, string]>(ctx.key)
  if (version !== GIT_WORKTREE) return gitBackend().pictureAt(workdir, version, path)
  const backend = filesBackend()
  return backend.pictureSource?.call(backend, path) ?? Promise.resolve(null)
})

export const gitFileQuery = (workdir: string, version: string, path: string): Query<GitFileText | null> => fileFamily.get(keyOf(workdir, version, path))
export const gitPictureQuery = (workdir: string, version: string, path: string): Query<string | null> => pictureFamily.get(keyOf(workdir, version, path))
export const gitRefsQuery = (workdir: string): Query<GitRefs | null> => refsFamily.get(keyOf(workdir))
export const gitLogQuery = (workdir: string, filter: GitLogFilter): Query<GitLog> => logFamily.get(keyOf(workdir, filter))
export const gitAuthorsQuery = (workdir: string): Query<readonly string[]> => authorsFamily.get(keyOf(workdir))
export const gitCommitQuery = (workdir: string, oid: string): Query<GitCommit> => commitFamily.get(keyOf(workdir, oid))
export const gitChangesQuery = (workdir: string, at: GitChangesAt): Query<GitChanges> => changesFamily.get(keyOf(workdir, at.target, at.from ?? null))
export const gitPatchQuery = (workdir: string, request: GitPatchRequest): Query<GitPatch> =>
  patchFamily.get(keyOf(workdir, request.base, request.target, request.path, request.from ?? null))

export const moreCommitsMutation = createMutation<{ workdir: string; filter: GitLogFilter; skip: number }, GitLog>('git.moreCommits', {
  key: (input) => keyOf(input.workdir, input.filter),
  run: (input) => readLog(input.workdir, input.filter, input.skip, LOG_NEXT_PAGE),
  settle: (page, input) => {
    gitLogQuery(input.workdir, input.filter).patch((shown) =>
      shown && shown.next === input.skip ? { commits: [...shown.commits, ...page.commits], next: page.next } : shown,
    )
  },
})

export function loadMoreCommits(workdir: string, filter: GitLogFilter): void {
  const shown = gitLogQuery(workdir, filter).get().data
  if (!shown || shown.next === null || moreCommitsMutation.isPending(keyOf(workdir, filter))) return
  void moreCommitsMutation.run({ workdir, filter, skip: shown.next })
}

function settleRefs(refs: GitRefs, workdir: string): void {
  gitRefsQuery(workdir).patch(refs)
  refreshGit(refs.root)
}

export const switchBranchMutation = createMutation<{ workdir: string; ref: string }, GitRefs>('git.switchBranch', {
  key: (input) => input.workdir,
  run: (input) => gitBackend().switchBranch(input.workdir, input.ref),
  settle: (refs, input) => settleRefs(refs, input.workdir),
})

export const createBranchMutation = createMutation<GitNewBranch & { workdir: string }, GitRefs>('git.createBranch', {
  key: (input) => input.workdir,
  run: ({ workdir, ...branch }) => gitBackend().createBranch(workdir, branch),
  settle: (refs, input) => settleRefs(refs, input.workdir),
})

function inRepo(workdir: string, repoRoot: string | null): boolean {
  if (repoRoot === null) return true
  const known = gitRefsQuery(workdir).get().data?.root
  return known === undefined ? workdir === repoRoot || workdir.startsWith(`${repoRoot}/`) : known === repoRoot
}

function invalidateIn<T>(family: QueryFamily<T>, repoRoot: string | null, moves: (key: string) => boolean = () => true): void {
  for (const key of family.keys()) if (inRepo(partsOf(key)[0], repoRoot) && moves(key)) family.invalidate(key)
}

const movesWithBranches = (key: string): boolean => {
  const [, target, from] = partsOf<[string, string | null]>(key)
  return target === GIT_WORKTREE || target.startsWith('refs/') || from !== null
}

const PASSING_VERSIONS: ReadonlySet<string> = new Set([GIT_WORKTREE, 'head'])

export function refreshGit(repoRoot: string | null = null): void {
  invalidateIn(refsFamily, repoRoot)
  invalidateIn(logFamily, repoRoot)
  invalidateIn(authorsFamily, repoRoot)
  invalidateIn(commitFamily, repoRoot)
  invalidateIn(changesFamily, repoRoot, movesWithBranches)
  invalidateIn(pictureFamily, repoRoot, (key) => PASSING_VERSIONS.has(partsOf<[string]>(key)[1]))
  invalidateIn(patchFamily, repoRoot, (key) => partsOf<[string | null, string]>(key)[2] === GIT_WORKTREE)
}

const watching: { views: number; stop?: () => void } = { views: 0 }

function startWatching(): void {
  const onFocus = () => refreshGit()
  const stop = gitBackend().watch(refreshGit)
  window.addEventListener('focus', onFocus)
  watching.stop = () => {
    stop()
    window.removeEventListener('focus', onFocus)
  }
}

export function useGitLive(workdir: string | null): void {
  useEffect(() => {
    if (!workdir) return
    watching.views += 1
    if (watching.views === 1) startWatching()
    void gitRefsQuery(workdir).ensure()
    return () => {
      watching.views -= 1
      if (watching.views > 0) return
      watching.stop?.()
      watching.stop = undefined
    }
  }, [workdir])
}

export function resetGitSource(): void {
  for (const family of [refsFamily, logFamily, authorsFamily, commitFamily, changesFamily, patchFamily, fileFamily, pictureFamily]) family.reset()
  moreCommitsMutation.reset()
  switchBranchMutation.reset()
  createBranchMutation.reset()
}
