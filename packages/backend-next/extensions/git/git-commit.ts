import { GIT_CONTAINING_MAX, GIT_HISTORY_TIMEOUT_MS, GIT_MESSAGE_MAX_CHARS, type GitCommit } from '@onething/contract/git'
import { LOG_ARGS, ROW_FIELDS, rowOf } from './git-log.js'
import { commitOf } from './git-revision.js'
import type { GitTool } from './git-run.js'

const DETAIL_FIELDS: readonly string[] = [...ROW_FIELDS, '%aE', '%cN', '%B']

export async function readCommit(tool: GitTool, root: string, revision: string): Promise<GitCommit> {
  const oid = await commitOf(tool, root, revision)
  const [detail, containing] = await Promise.all([
    tool.check(root, [...LOG_ARGS, '--max-count=1', `--format=${DETAIL_FIELDS.join('%x00')}`, oid, '--']),
    tool.check(root, ['for-each-ref', `--contains=${oid}`, '--sort=-committerdate', '--format=%(symref)%00%(refname:lstrip=2)', 'refs/heads', 'refs/remotes'], { timeoutMs: GIT_HISTORY_TIMEOUT_MS }),
  ])
  const fields = detail.stdout.toString('utf8').split('\0')
  const [authorEmail, committer, body] = fields.slice(ROW_FIELDS.length)
  const message = body.trimEnd()
  const names = containing.stdout.toString('utf8').split('\n').filter((line) => line.startsWith('\0')).map((line) => line.slice(1))
  return {
    ...rowOf(fields),
    message: message.slice(0, GIT_MESSAGE_MAX_CHARS),
    messageTruncated: message.length > GIT_MESSAGE_MAX_CHARS,
    authorEmail,
    committer,
    containedIn: names.slice(0, GIT_CONTAINING_MAX),
    containedInTruncated: names.length > GIT_CONTAINING_MAX,
  }
}
