import path from 'node:path'
import { GIT_NUMSTAT_BINARY_SNIFF_BYTES, GIT_UNTRACKED_COUNT_BUDGET_BYTES, type GitLineCount, type GitLineTotal, type GitStatusEntry } from '@onething/contract/git'
import type { FileAccess, FileStat } from '@onething/backend-next/extension'

export type SensitiveCheck = (realPath: string) => boolean

export const NUMSTAT_ARGS: readonly string[] = ['diff', '--numstat', '-z', '--no-color', '--no-ext-diff', '--no-textconv']

const BINARY_LINES: GitLineCount = { added: 0, deleted: 0, binary: true }

const SYMLINK_LINES: GitLineCount = { added: 1, deleted: 0, binary: false }

const UNTRACKED_CHUNK = 32

export function parseNumstat(output: Buffer): Map<string, GitLineCount> {
  const records = output.toString('utf8').split('\0')
  const counts = new Map<string, GitLineCount>()
  for (let index = 0; index < records.length; index++) {
    const record = records[index]
    const firstTab = record.indexOf('\t')
    const secondTab = firstTab < 0 ? -1 : record.indexOf('\t', firstTab + 1)
    if (secondTab < 0) continue
    const inline = record.slice(secondTab + 1)
    const file = inline === '' ? records[index + 2] ?? '' : inline
    if (inline === '') index += 2
    if (file === '') continue
    const added = record.slice(0, firstTab)
    const deleted = record.slice(firstTab + 1, secondTab)
    const count = added === '-' || deleted === '-' ? BINARY_LINES : { added: Number(added), deleted: Number(deleted), binary: false }
    const previous = counts.get(file)
    counts.set(file, previous === undefined ? count : { added: previous.added + count.added, deleted: previous.deleted + count.deleted, binary: previous.binary || count.binary })
  }
  return counts
}

export function linesOfNewFile(bytes: Buffer): GitLineCount {
  if (bytes.subarray(0, GIT_NUMSTAT_BINARY_SNIFF_BYTES).includes(0)) return BINARY_LINES
  let newlines = 0
  for (let at = bytes.indexOf(0x0a); at !== -1; at = bytes.indexOf(0x0a, at + 1)) newlines += 1
  const unterminated = bytes.length > 0 && bytes[bytes.length - 1] !== 0x0a ? 1 : 0
  return { added: newlines + unterminated, deleted: 0, binary: false }
}

async function inChunks<T, R>(items: readonly T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let start = 0; start < items.length; start += size) results.push(...(await Promise.all(items.slice(start, start + size).map(run))))
  return results
}

interface UntrackedFacts {
  readonly path: string
  readonly location: string | null
  readonly real: string | null
  readonly stat: FileStat | null
}

type UntrackedPlan =
  | { readonly path: string; readonly lines: GitLineCount }
  | { readonly path: string; readonly read: string; readonly bytes: number }
  | { readonly path: string; readonly skip: true }

async function factsOf(files: FileAccess, root: string, relative: string): Promise<UntrackedFacts> {
  const absolute = path.join(root, ...relative.split('/'))
  const [parent, real] = await Promise.all([files.realpath(path.dirname(absolute)), files.realpath(absolute)])
  return { path: relative, location: parent === null ? null : path.join(parent, path.basename(absolute)), real, stat: real === null ? null : await files.stat(real) }
}

function planUntracked(facts: readonly UntrackedFacts[], sensitive: SensitiveCheck, budgetBytes: number): UntrackedPlan[] {
  let remaining = budgetBytes
  return facts.map((fact): UntrackedPlan => {
    if (fact.location === null || fact.real === null || sensitive(fact.location) || sensitive(fact.real)) return { path: fact.path, skip: true }
    if (fact.real !== fact.location) return { path: fact.path, lines: SYMLINK_LINES }
    if (fact.stat?.kind !== 'file' || fact.stat.bytes > remaining) return { path: fact.path, skip: true }
    remaining -= fact.stat.bytes
    return { path: fact.path, read: fact.real, bytes: fact.stat.bytes }
  })
}

export async function countUntracked(files: FileAccess, root: string, untracked: readonly string[], sensitive: SensitiveCheck, budgetBytes = GIT_UNTRACKED_COUNT_BUDGET_BYTES): Promise<Map<string, GitLineCount>> {
  const plans = planUntracked(await inChunks(untracked, UNTRACKED_CHUNK, (relative) => factsOf(files, root, relative)), sensitive, budgetBytes)
  const counts = new Map<string, GitLineCount>()
  await inChunks(plans, UNTRACKED_CHUNK, async (plan) => {
    if ('lines' in plan) counts.set(plan.path, plan.lines)
    if (!('read' in plan)) return
    const head = await files.readHead(plan.read, plan.bytes)
    if (head !== null) counts.set(plan.path, linesOfNewFile(head.bytes))
  })
  return counts
}

export interface NumstatSides {
  readonly staged: ReadonlyMap<string, GitLineCount>
  readonly unstaged: ReadonlyMap<string, GitLineCount>
}

function changedOn(entry: GitStatusEntry, side: 'staged' | 'unstaged'): boolean {
  if (entry.conflict !== null) return false
  return side === 'staged' ? entry.staged !== null : entry.unstaged !== null || entry.untracked
}

function totalOf(entries: readonly GitStatusEntry[], side: 'staged' | 'unstaged'): GitLineTotal {
  const total = { files: 0, added: 0, deleted: 0, binaryFiles: 0, uncountedFiles: 0 }
  for (const entry of entries) {
    if (!changedOn(entry, side)) continue
    const lines = (side === 'staged' ? entry.stagedLines : entry.unstagedLines) ?? null
    if (lines === null) {
      total.uncountedFiles += 1
      continue
    }
    total.files += 1
    total.added += lines.added
    total.deleted += lines.deleted
    if (lines.binary) total.binaryFiles += 1
  }
  return total
}

export async function linesOf(files: FileAccess, root: string, entries: readonly GitStatusEntry[], numstat: NumstatSides, sensitive: SensitiveCheck): Promise<{ entries: GitStatusEntry[]; lineTotals: { staged: GitLineTotal; unstaged: GitLineTotal } }> {
  const untracked = await countUntracked(files, root, entries.filter((entry) => entry.untracked).map((entry) => entry.path), sensitive)
  const counted = entries.map((entry): GitStatusEntry => ({
    ...entry,
    stagedLines: changedOn(entry, 'staged') ? numstat.staged.get(entry.path) ?? null : null,
    unstagedLines: !changedOn(entry, 'unstaged') ? null : entry.untracked ? untracked.get(entry.path) ?? null : numstat.unstaged.get(entry.path) ?? null,
  }))
  return { entries: counted, lineTotals: { staged: totalOf(counted, 'staged'), unstaged: totalOf(counted, 'unstaged') } }
}
