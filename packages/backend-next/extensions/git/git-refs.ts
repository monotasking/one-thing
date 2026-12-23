import { GIT_HISTORY_TIMEOUT_MS, GIT_REFS_MAX, type GitRef, type GitRefs } from '@onething/contract/git'
import { findCommit } from './git-revision.js'
import type { GitTool } from './git-run.js'

export const REF_SCOPES: readonly string[] = ['refs/heads', 'refs/remotes', 'refs/tags']

const FIELDS = ['refname', 'symref', 'objecttype', 'objectname', '*objecttype', '*objectname', 'upstream', 'upstream:track,nobracket', 'committerdate:unix', '*committerdate:unix', 'worktreepath']

const FORMAT = `--format=${FIELDS.map((field) => `%(${field})`).join('%00')}`

const KINDS: readonly { readonly prefix: string; readonly kind: GitRef['kind'] }[] = [
  { prefix: 'refs/heads/', kind: 'branch' },
  { prefix: 'refs/remotes/', kind: 'remote' },
  { prefix: 'refs/tags/', kind: 'tag' },
]

const REMOTE_HEAD = /^refs\/remotes\/[^/]+\/HEAD$/

interface ListedRef {
  readonly ref: Omit<GitRef, 'merged'>
}

interface ListedHead {
  readonly remoteHead: string
  readonly target: string
}

function trackOf(track: string): Pick<GitRef, 'ahead' | 'behind' | 'upstreamGone'> {
  if (track === 'gone') return { ahead: null, behind: null, upstreamGone: true }
  const count = (word: string): number => Number(new RegExp(`${word} (\\d+)`).exec(track)?.[1] ?? 0)
  return { ahead: count('ahead'), behind: count('behind'), upstreamGone: false }
}

function listedOf(line: string): ListedRef | ListedHead | null {
  const [ref, symref, type, oid, peeledType, peeledOid, upstream, track, committedAt, peeledCommittedAt, worktree] = line.split('\0')
  if (symref !== '' && REMOTE_HEAD.test(ref)) return { remoteHead: ref, target: symref }
  const known = KINDS.find((candidate) => ref.startsWith(candidate.prefix))
  const commit = type === 'commit' ? oid : peeledType === 'commit' ? peeledOid : null
  if (known === undefined || commit === null) return null
  const seconds = type === 'commit' ? committedAt : peeledCommittedAt
  return {
    ref: {
      ref,
      name: ref.slice(known.prefix.length),
      kind: known.kind,
      oid: commit,
      upstream: upstream === '' ? null : upstream,
      ...(upstream === '' ? { ahead: null, behind: null, upstreamGone: false } : trackOf(track)),
      committedAt: seconds === '' ? null : Number(seconds) * 1000,
      worktree: worktree === '' ? null : worktree,
    },
  }
}

function mainOf(refs: readonly ListedRef[], heads: readonly ListedHead[]): string | null {
  const local = new Set(refs.filter(({ ref }) => ref.kind === 'branch').map(({ ref }) => ref.name))
  const fromRemote = [...heads].sort((a, b) => Number(b.remoteHead === 'refs/remotes/origin/HEAD') - Number(a.remoteHead === 'refs/remotes/origin/HEAD')).map((head) => head.target.split('/').slice(3).join('/'))
  const name = [...fromRemote, 'main', 'master'].find((candidate) => local.has(candidate))
  return name === undefined ? null : `refs/heads/${name}`
}

export async function readRefs(tool: GitTool, root: string): Promise<GitRefs> {
  const options = { timeoutMs: GIT_HISTORY_TIMEOUT_MS }
  const [listing, symbolic, oid] = await Promise.all([
    tool.check(root, ['for-each-ref', `--count=${GIT_REFS_MAX + 1}`, '--sort=-creatordate', FORMAT, ...REF_SCOPES], options),
    tool.run(root, ['symbolic-ref', '--quiet', 'HEAD']),
    findCommit(tool, root, 'HEAD'),
  ])
  const lines = listing.stdout.toString('utf8').split('\n').filter((line) => line !== '')
  const listed = lines.slice(0, GIT_REFS_MAX).map(listedOf)
  const refs = listed.filter((one): one is ListedRef => one !== null && 'ref' in one)
  const main = mainOf(refs, listed.filter((one): one is ListedHead => one !== null && 'remoteHead' in one))
  const merged = main === null ? new Set<string>() : new Set((await tool.check(root, ['for-each-ref', `--merged=${main}`, '--format=%(refname)', ...REF_SCOPES], options)).stdout.toString('utf8').split('\n'))
  return {
    root,
    head: { branch: symbolic.exitCode === 0 ? symbolic.stdout.toString('utf8').trim() : null, oid },
    main,
    refs: refs.map(({ ref }) => ({ ...ref, merged: merged.has(ref.ref) })),
    truncated: lines.length > GIT_REFS_MAX,
  }
}

export async function refsDigest(tool: GitTool, root: string): Promise<string> {
  return (await tool.check(root, ['for-each-ref', '--format=%(objectname) %(refname)', ...REF_SCOPES])).stdout.toString('utf8')
}
