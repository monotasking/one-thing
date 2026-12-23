import { GIT_STATUS_MAX_ENTRIES, GIT_STATUS_TIMEOUT_MS, type GitBranch, type GitChange, type GitConflict, type GitStatus, type GitStatusEntry } from '@onething/contract/git'
import { linesOf, parseNumstat, NUMSTAT_ARGS, type SensitiveCheck } from './git-lines.js'
import { refsDigest } from './git-refs.js'
import type { GitTool } from './git-run.js'

const CHANGE_BY_LETTER: Readonly<Record<string, GitChange>> = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', T: 'typechange' }

const CONFLICT_BY_XY: Readonly<Record<string, GitConflict>> = {
  UU: 'both-modified', AA: 'both-added', DD: 'both-deleted', AU: 'added-by-us', UA: 'added-by-them', DU: 'deleted-by-us', UD: 'deleted-by-them',
}

export const STATUS_ARGS: readonly string[] = ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']

export interface ParsedStatus {
  readonly branch: GitBranch
  readonly entries: GitStatusEntry[]
  readonly truncated: boolean
}

function fieldsThenPath(record: string, fieldCount: number): { readonly fields: readonly string[]; readonly path: string } {
  const fields: string[] = []
  let at = 0
  for (let index = 0; index < fieldCount; index++) {
    const space = record.indexOf(' ', at)
    fields.push(record.slice(at, space))
    at = space + 1
  }
  return { fields, path: record.slice(at) }
}

export const changeOf = (letter: string): GitChange | null => CHANGE_BY_LETTER[letter] ?? null

export function parsePorcelainV2(output: Buffer, maxEntries = GIT_STATUS_MAX_ENTRIES): ParsedStatus {
  const records = output.toString('utf8').split('\0')
  const branch: { head: string | null; oid: string | null; upstream: string | null; ahead: number | null; behind: number | null } = { head: null, oid: null, upstream: null, ahead: null, behind: null }
  const entries: GitStatusEntry[] = []
  let truncated = false
  for (let index = 0; index < records.length; index++) {
    const record = records[index]
    if (record === '') continue
    if (record.startsWith('# ')) {
      const [key = '', ...rest] = record.slice(2).split(' ')
      const value = rest.join(' ')
      if (key === 'branch.oid') branch.oid = value === '(initial)' ? null : value
      if (key === 'branch.head') branch.head = value === '(detached)' ? null : value
      if (key === 'branch.upstream') branch.upstream = value
      if (key === 'branch.ab') {
        const match = /^\+(\d+) -(\d+)$/.exec(value)
        if (match !== null) [branch.ahead, branch.behind] = [Number(match[1]), Number(match[2])]
      }
      continue
    }
    let entry: GitStatusEntry | null = null
    if (record.startsWith('1 ')) {
      const { fields, path } = fieldsThenPath(record, 8)
      entry = { path, from: null, staged: changeOf(fields[1][0]), unstaged: changeOf(fields[1][1]), conflict: null, untracked: false, submodule: fields[2].startsWith('S') }
    } else if (record.startsWith('2 ')) {
      const { fields, path } = fieldsThenPath(record, 9)
      index += 1
      entry = { path, from: records[index] ?? null, staged: changeOf(fields[1][0]), unstaged: changeOf(fields[1][1]), conflict: null, untracked: false, submodule: fields[2].startsWith('S') }
    } else if (record.startsWith('u ')) {
      const { fields, path } = fieldsThenPath(record, 10)
      entry = { path, from: null, staged: null, unstaged: null, conflict: CONFLICT_BY_XY[fields[1]] ?? 'both-modified', untracked: false, submodule: fields[2].startsWith('S') }
    } else if (record.startsWith('? ')) {
      entry = { path: record.slice(2), from: null, staged: null, unstaged: null, conflict: null, untracked: true, submodule: false }
    }
    if (entry === null) continue
    if (entries.length >= maxEntries) {
      truncated = true
      break
    }
    entries.push(entry)
  }
  return { branch, entries, truncated }
}

export async function readStatus(tool: GitTool, workdir: string, now: number, sensitive: SensitiveCheck): Promise<GitStatus> {
  const repo = await tool.repoOf(workdir)
  const options = { timeoutMs: GIT_STATUS_TIMEOUT_MS }
  const [outcome, staged, unstaged] = await Promise.all([
    tool.check(repo.root, STATUS_ARGS, options),
    tool.check(repo.root, [...NUMSTAT_ARGS, '--cached'], options),
    tool.check(repo.root, NUMSTAT_ARGS, options),
  ])
  const parsed = parsePorcelainV2(outcome.stdout)
  const lines = await linesOf(tool.api.files, repo.root, parsed.entries, { staged: parseNumstat(staged.stdout), unstaged: parseNumstat(unstaged.stdout) }, sensitive)
  return { root: repo.root, workdir: repo.prefix, branch: parsed.branch, ...lines, truncated: parsed.truncated || outcome.overflowed, refreshedAt: now }
}

const fingerprint = (status: GitStatus): string => JSON.stringify([status.root, status.branch, status.entries, status.truncated])

export class GitStatuses {
  private readonly latest = new Map<string, GitStatus>()
  private readonly prints = new Map<string, string>()
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(
    private readonly tool: GitTool,
    private readonly now: () => number,
    private readonly sensitive: () => Promise<SensitiveCheck>,
    private readonly changed: (sessionId: string, status: GitStatus) => void,
  ) {}

  async status(sessionId: string, workdir: string, refresh: boolean): Promise<GitStatus> {
    const cached = this.latest.get(workdir)
    if (cached !== undefined && !refresh) return cached
    return this.refresh(sessionId, workdir)
  }

  refresh(sessionId: string, workdir: string): Promise<GitStatus> {
    const run = async (): Promise<GitStatus> => {
      const next = await readStatus(this.tool, workdir, this.now(), await this.sensitive())
      const print = `${fingerprint(next)}\n${await refsDigest(this.tool, next.root)}`
      const same = this.prints.get(workdir) === print
      this.latest.set(workdir, next)
      this.prints.set(workdir, print)
      if (!same) this.changed(sessionId, next)
      return next
    }
    const queued = (this.queues.get(workdir) ?? Promise.resolve()).catch(() => {}).then(run)
    this.queues.set(workdir, queued)
    return queued
  }
}
