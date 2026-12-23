import { GIT_CHANGES_MAX_FILES, GIT_HISTORY_TIMEOUT_MS, GIT_PATCH_MAX_BYTES, GIT_WORKTREE, type GitChangedFile, type GitChanges, type GitPatch } from '@onething/contract/git'
import { DIFF_ARGS, isUntracked, parseUnifiedDiff, readNewFile } from './git-diff.js'
import { countUntracked, NUMSTAT_ARGS, parseNumstat, type SensitiveCheck } from './git-lines.js'
import { commitOf, findCommit } from './git-revision.js'
import type { GitTool } from './git-run.js'
import { changeOf } from './git-status.js'

export interface ChangesRequest {
  readonly target: string
  readonly from: string | null
}

export interface PatchRequest {
  readonly base: string | null
  readonly target: string
  readonly path: string
  readonly from: string | null
}

async function comparedTrees(tool: GitTool, root: string, base: string | null, target: string): Promise<readonly string[]> {
  const left = base ?? (await tool.check(root, ['hash-object', '-t', 'tree', '/dev/null'])).stdout.toString('utf8').trim()
  return target === GIT_WORKTREE ? [left] : [left, target]
}

async function forkOf(tool: GitTool, root: string, from: string, target: string): Promise<string> {
  const start = await commitOf(tool, root, from)
  const outcome = await tool.run(root, ['merge-base', start, target], { timeoutMs: GIT_HISTORY_TIMEOUT_MS })
  return outcome.exitCode === 0 ? outcome.stdout.toString('utf8').trim() : start
}

async function endsOf(tool: GitTool, root: string, request: ChangesRequest): Promise<Pick<GitChanges, 'base' | 'target'>> {
  if (request.target === GIT_WORKTREE) {
    const head = await findCommit(tool, root, 'HEAD')
    return { target: GIT_WORKTREE, base: head === null || request.from === null ? head : await forkOf(tool, root, request.from, head) }
  }
  const target = await commitOf(tool, root, request.target)
  return { target, base: request.from === null ? await findCommit(tool, root, `${target}^1`) : await forkOf(tool, root, request.from, target) }
}

export function parseNameStatus(output: Buffer): Omit<GitChangedFile, 'lines'>[] {
  const records = output.toString('utf8').split('\0')
  const files = new Map<string, Omit<GitChangedFile, 'lines'>>()
  for (let at = 0; at + 1 < records.length;) {
    const change = changeOf(records[at][0]) ?? 'modified'
    const moved = change === 'renamed' || change === 'copied'
    const path = records[at + (moved ? 2 : 1)]
    files.set(path, { path, from: moved ? records[at + 1] : null, change })
    at += moved ? 3 : 2
  }
  return [...files.values()]
}

async function untrackedFiles(tool: GitTool, root: string, sensitive: SensitiveCheck): Promise<GitChangedFile[]> {
  const listed = await tool.check(root, ['ls-files', '-z', '--others', '--exclude-standard'], { timeoutMs: GIT_HISTORY_TIMEOUT_MS })
  const paths = listed.stdout.toString('utf8').split('\0').filter((file) => file !== '').slice(0, GIT_CHANGES_MAX_FILES + 1)
  const counts = await countUntracked(tool.api.files, root, paths, sensitive)
  return paths.map((path) => ({ path, from: null, change: 'added', lines: counts.get(path) ?? null }))
}

export async function readChanges(tool: GitTool, root: string, request: ChangesRequest, sensitive: SensitiveCheck): Promise<GitChanges> {
  const ends = await endsOf(tool, root, request)
  const trees = await comparedTrees(tool, root, ends.base, ends.target)
  const options = { timeoutMs: GIT_HISTORY_TIMEOUT_MS }
  const [names, numbers, untracked] = await Promise.all([
    tool.check(root, [...DIFF_ARGS, '-M', '-z', '--name-status', ...trees, '--'], options),
    tool.check(root, [...NUMSTAT_ARGS, '-M', ...trees, '--'], options),
    ends.target === GIT_WORKTREE ? untrackedFiles(tool, root, sensitive) : [],
  ])
  const lines = parseNumstat(numbers.stdout)
  const files = [...parseNameStatus(names.stdout).map((file) => ({ ...file, lines: lines.get(file.path) ?? null })), ...untracked]
  return { ...ends, files: files.slice(0, GIT_CHANGES_MAX_FILES), truncated: files.length > GIT_CHANGES_MAX_FILES }
}

export async function readPatch(tool: GitTool, root: string, request: PatchRequest): Promise<GitPatch> {
  const base = { path: request.path, from: request.from }
  if (request.target === GIT_WORKTREE && request.from === null && (await isUntracked(tool, root, request.path))) return { ...base, ...(await readNewFile(tool, root, request.path, GIT_PATCH_MAX_BYTES)) }
  const trees = await comparedTrees(tool, root, request.base, request.target)
  const renames = request.from === null ? ['--no-renames'] : ['-M']
  const outcome = await tool.check(root, [...DIFF_ARGS, ...renames, ...trees, '--', ...(request.from === null ? [] : [request.from]), request.path], { maxOutputBytes: GIT_PATCH_MAX_BYTES })
  return { ...base, ...parseUnifiedDiff(outcome.stdout.toString('utf8')), truncated: outcome.overflowed }
}
