import { GIT_AUTHORS_MAX, GIT_HISTORY_TIMEOUT_MS, GIT_LOG_PAGE, GIT_SUBJECT_MAX_CHARS, type GitCommitRow, type GitLog, type GitLogFilter } from '@onething/contract/git'
import { commitOf, findCommit } from './git-revision.js'
import type { GitTool } from './git-run.js'

export const ROW_FIELDS: readonly string[] = ['%H', '%P', '%aN', '%at', '%ct', '%s']

export const LOG_ARGS: readonly string[] = ['log', '-z', '--no-color', '--no-show-signature', '--no-patch', '--encoding=UTF-8']

const EVERY_REF: readonly string[] = ['--branches', '--remotes', '--tags']

const COMMIT_NUMBER = /^[0-9a-f]{4,64}$/i

export function rowOf(fields: readonly string[]): GitCommitRow {
  const [oid, parents, author, authoredAt, committedAt, subject] = fields
  return {
    oid,
    parents: parents === '' ? [] : parents.split(' '),
    subject: subject.slice(0, GIT_SUBJECT_MAX_CHARS),
    author,
    authoredAt: Number(authoredAt) * 1000,
    committedAt: Number(committedAt) * 1000,
  }
}

function rowsOf(output: Buffer): GitCommitRow[] {
  const fields = output.toString('utf8').split('\0')
  const rows: GitCommitRow[] = []
  for (let at = 0; at + ROW_FIELDS.length <= fields.length; at += ROW_FIELDS.length) rows.push(rowOf(fields.slice(at, at + ROW_FIELDS.length)))
  return rows
}

async function startOf(tool: GitTool, root: string, ref: string | undefined): Promise<readonly string[]> {
  if (ref !== undefined) return [await commitOf(tool, root, ref)]
  const head = await findCommit(tool, root, 'HEAD')
  return head === null ? EVERY_REF : [...EVERY_REF, head]
}

function filterArgs(filter: GitLogFilter): string[] {
  const text = filter.search?.trim() ?? ''
  const author = filter.author?.trim() ?? ''
  return [
    ...(text === '' && author === '' ? [] : ['--regexp-ignore-case', '--fixed-strings']),
    ...(text === '' ? [] : [`--grep=${text}`]),
    ...(author === '' ? [] : [`--author=${author}`]),
    ...(filter.since === undefined ? [] : [`--since=${new Date(filter.since).toISOString()}`]),
    ...(filter.until === undefined ? [] : [`--until=${new Date(filter.until).toISOString()}`]),
  ]
}

async function numbered(tool: GitTool, root: string, search: string | undefined): Promise<GitCommitRow[]> {
  const text = search?.trim() ?? ''
  const oid = COMMIT_NUMBER.test(text) ? await findCommit(tool, root, text) : null
  if (oid === null) return []
  return rowsOf((await tool.check(root, [...LOG_ARGS, '--max-count=1', `--format=${ROW_FIELDS.join('%x00')}`, oid, '--'])).stdout)
}

export async function readLog(tool: GitTool, root: string, filter: GitLogFilter, page: { readonly skip?: number; readonly limit?: number }): Promise<GitLog> {
  const skip = page.skip ?? 0
  const limit = page.limit ?? GIT_LOG_PAGE
  const [start, exact] = await Promise.all([startOf(tool, root, filter.ref), numbered(tool, root, filter.search)])
  const outcome = await tool.check(root, [
    ...LOG_ARGS, '--topo-order', `--skip=${skip}`, `--max-count=${limit + 1}`, `--format=${ROW_FIELDS.join('%x00')}`,
    ...filterArgs(filter), ...start, '--', ...(filter.path === undefined ? [] : [filter.path]),
  ], { timeoutMs: GIT_HISTORY_TIMEOUT_MS })
  const rows = rowsOf(outcome.stdout)
  const found = rows.slice(0, limit).filter((row) => row.oid !== exact[0]?.oid)
  return { commits: skip === 0 ? [...exact, ...found] : found, next: rows.length > limit ? skip + limit : null }
}

export async function readAuthors(tool: GitTool, root: string): Promise<string[]> {
  const outcome = await tool.check(root, ['shortlog', '--summary', '--numbered', ...(await startOf(tool, root, undefined))], { timeoutMs: GIT_HISTORY_TIMEOUT_MS })
  return outcome.stdout.toString('utf8').split('\n').map((line) => line.slice(line.indexOf('\t') + 1)).filter((name) => name !== '').slice(0, GIT_AUTHORS_MAX)
}
