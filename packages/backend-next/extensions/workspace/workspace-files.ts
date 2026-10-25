import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { PickMatch } from '@onething/contract/shapes'
import { WORKSPACE_ALWAYS_SKIPPED, WORKSPACE_FILES_MAX, WORKSPACE_FILES_TTL_MS, type WorkspaceFile } from '@onething/contract/workspace'
import type { DirEntry, FileAccess, PickHit } from '@onething/backend-next/extension'
import { findGitRepo, trackedPaths, type GitRepo } from './workspace-git.js'
import { IgnoreRules } from './workspace-ignore.js'

export interface WorkspaceListing {
  readonly root: string
  readonly paths: readonly string[]
  readonly basenames: readonly string[]
  readonly truncated: boolean
  readonly sensitiveWorkdir: boolean
  readonly scannedAt: number
}

export type SensitiveCheck = (realPath: string) => boolean

export interface WorkspaceScanOptions {
  readonly maxFiles?: number
  readonly sensitive?: SensitiveCheck
}

export type PickFn = (query: string, texts: readonly string[], options: { readonly limit: number }) => readonly PickHit[]

const ALWAYS_SKIPPED: ReadonlySet<string> = new Set(WORKSPACE_ALWAYS_SKIPPED)

const LISTINGS_KEPT = 8

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export const isInside = (root: string, file: string): boolean => file === root || file.startsWith(`${root}${path.sep}`)

export async function workdirRoot(files: FileAccess, workdir: string): Promise<string> {
  const root = await files.realpath(workdir)
  if (root === null || (await files.stat(root))?.kind !== 'directory') throw new ContractError('WORKDIR_NOT_FOUND', `会话记着的工作目录不在了:${workdir}`, { workdir })
  return root
}

interface PendingDir {
  readonly dir: string
  readonly relative: string
  readonly rules: IgnoreRules
}

const SCAN_CONCURRENCY = 16

export async function mapConcurrently<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (let index = next++; index < items.length; index = next++) results[index] = await run(items[index])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

async function readDir(files: FileAccess, pending: PendingDir): Promise<{ readonly pending: PendingDir; readonly entries: readonly DirEntry[]; readonly rules: IgnoreRules }> {
  const entries = (await files.list(pending.dir) ?? []).sort((a, b) => byCodeUnit(a.name, b.name))
  const hasIgnoreFile = entries.some((entry) => entry.name === '.gitignore' && entry.kind === 'file')
  return { pending, entries, rules: hasIgnoreFile ? pending.rules.with(pending.dir, await files.readText(path.join(pending.dir, '.gitignore'))) : pending.rules }
}

export async function scanWorkdir(files: FileAccess, workdir: string, now: number, options: WorkspaceScanOptions = {}): Promise<WorkspaceListing> {
  const maxFiles = options.maxFiles ?? WORKSPACE_FILES_MAX
  const sensitive = options.sensitive ?? ((): boolean => false)
  const root = await workdirRoot(files, workdir)
  if (sensitive(root)) return { root, paths: [], basenames: [], truncated: false, sensitiveWorkdir: true, scannedAt: now }
  const repo = await findGitRepo(files, root)
  const paths: string[] = []
  let level: PendingDir[] = [{ dir: root, relative: '', rules: await IgnoreRules.above(files, root, repo) }]
  let truncated = false
  while (level.length > 0 && !truncated) {
    const nextLevel: PendingDir[] = []
    for (const { pending, entries, rules } of await mapConcurrently(level, SCAN_CONCURRENCY, (dir) => readDir(files, dir))) {
      for (const entry of entries) {
        if (ALWAYS_SKIPPED.has(entry.name)) continue
        const absolute = path.join(pending.dir, entry.name)
        const relative = pending.relative === '' ? entry.name : `${pending.relative}/${entry.name}`
        if (entry.kind === 'directory') {
          if (!rules.ignores(absolute, true) && !sensitive(absolute)) nextLevel.push({ dir: absolute, relative, rules })
          continue
        }
        if (rules.ignores(absolute, false) || sensitive(absolute)) continue
        if (entry.kind === 'file' || (entry.kind === 'symlink' && (await symlinkedFileInside(files, root, absolute, sensitive)))) paths.push(relative)
        if (paths.length >= maxFiles) break
      }
      if (paths.length >= maxFiles) {
        truncated = true
        break
      }
    }
    level = nextLevel
  }
  if (!truncated && repo !== null) truncated = await addTrackedButIgnored(files, root, repo, paths, maxFiles, sensitive)
  paths.sort(byCodeUnit)
  return { root, paths, basenames: paths.map((file) => file.slice(file.lastIndexOf('/') + 1)), truncated, sensitiveWorkdir: false, scannedAt: now }
}

async function addTrackedButIgnored(files: FileAccess, root: string, repo: GitRepo, paths: string[], maxFiles: number, sensitive: SensitiveCheck): Promise<boolean> {
  const tracked = await trackedPaths(files, repo)
  if (tracked === null) return false
  const prefix = path.relative(repo.root, root).split(path.sep).join('/')
  const listed = new Set(paths)
  for (const file of tracked) {
    if (prefix !== '' && !file.startsWith(`${prefix}/`)) continue
    const relative = prefix === '' ? file : file.slice(prefix.length + 1)
    if (listed.has(relative) || relative.split('/').some((part) => ALWAYS_SKIPPED.has(part))) continue
    const absolute = path.join(root, ...relative.split('/'))
    const target = await files.realpath(absolute)
    if (target === null || !isInside(root, target) || sensitive(target) || (await files.stat(target))?.kind !== 'file') continue
    paths.push(relative)
    if (paths.length >= maxFiles) return true
  }
  return false
}

async function symlinkedFileInside(files: FileAccess, root: string, link: string, sensitive: SensitiveCheck): Promise<boolean> {
  const target = await files.realpath(link)
  if (target === null || !isInside(root, target) || sensitive(target)) return false
  return (await files.stat(target))?.kind === 'file'
}

export function pickFiles(listing: WorkspaceListing, query: string | undefined, limit: number, pick: PickFn): WorkspaceFile[] {
  if (query === undefined || query.trim() === '') return listing.paths.slice(0, limit).map((file) => ({ path: file }))
  const byName = query.includes('/') ? [] : pick(query, listing.basenames, { limit })
  const named = new Set(byName.map((hit) => hit.index))
  const items: WorkspaceFile[] = byName.map((hit) => {
    const file = listing.paths[hit.index]
    const offset = file.length - listing.basenames[hit.index].length
    return { path: file, match: matchOf(hit, offset) }
  })
  if (items.length >= limit) return items
  for (const hit of pick(query, listing.paths, { limit })) {
    if (items.length >= limit) break
    if (!named.has(hit.index)) items.push({ path: listing.paths[hit.index], match: matchOf(hit, 0) })
  }
  return items
}

function matchOf(hit: PickHit, offset: number): PickMatch {
  return { tier: hit.tier, ranges: hit.ranges.map((range) => ({ start: range.start + offset, end: range.end + offset })) }
}

export class WorkspaceFileLists {
  private readonly listings = new Map<string, { readonly listing: Promise<WorkspaceListing>; readonly startedAt: number }>()

  constructor(private readonly files: FileAccess, private readonly now: () => number, private readonly sensitiveCheck: () => Promise<SensitiveCheck>) {}

  async listing(workdir: string, refresh = false): Promise<WorkspaceListing> {
    const now = this.now()
    const cached = this.listings.get(workdir)
    if (cached !== undefined && !refresh && now - cached.startedAt < WORKSPACE_FILES_TTL_MS) return cached.listing
    const listing = this.sensitiveCheck().then((sensitive) => scanWorkdir(this.files, workdir, now, { sensitive }))
    this.listings.delete(workdir)
    this.listings.set(workdir, { listing, startedAt: now })
    listing.catch(() => { if (this.listings.get(workdir)?.listing === listing) this.listings.delete(workdir) })
    for (const stale of [...this.listings.keys()].slice(0, Math.max(0, this.listings.size - LISTINGS_KEPT))) this.listings.delete(stale)
    return listing
  }

  invalidate(workdir: string): void {
    this.listings.delete(workdir)
  }

  invalidateOverlapping(dir: string): void {
    for (const workdir of [...this.listings.keys()]) if (isInside(path.resolve(workdir), dir) || isInside(dir, path.resolve(workdir))) this.listings.delete(workdir)
  }
}
