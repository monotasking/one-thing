import { useEffect } from 'react'
import { chooseBackend } from './backends'
import type { ChangesBackend } from './changes-backend'
import { legacyChangesBackend, readLegacyGitDiff } from './changes-backend-legacy'
import { createQueryFamily } from './kernel'
import type { Query } from './kernel'
import { NextChangesBackend } from './next/changes-next'



export type GitFileStatus =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'conflicted'
  | 'typechange'

export interface GitChangedFile {
  path: string
  status: GitFileStatus
  staged: boolean
  unstaged: boolean
  add?: number
  del?: number
  binary?: boolean
  oldPath?: string
}

export interface GitStatusView {
  repo: boolean
  root?: string
  scope?: string
  branch?: string
  head?: string
  files?: GitChangedFile[]
  stat?: { add: number; del: number; files: number }
}

export interface GitDiffView {
  path: string
  text: string
  binary: boolean
  truncated: boolean
}

export interface GitFileText {
  text: string
  binary: boolean
  truncated: boolean
  bytes: number
}

export interface GitFileView {
  path: string
  head: GitFileText | null
  work: GitFileText | null
}


const legacyChanges = (): ChangesBackend => legacyChangesBackend
const nextChanges = (): ChangesBackend => new NextChangesBackend()
function changesBackend(): ChangesBackend {
  return chooseBackend({ legacy: legacyChanges, next: nextChanges })
}


export const statusQuery = createQueryFamily<GitStatusView>('changes.status', (ctx) => changesBackend().status(ctx.key))

export const diffQuery = createQueryFamily<GitDiffView>('changes.diff', (ctx) => {
  const at = splitDiffKey(ctx.key)
  return readLegacyGitDiff(at.root, at.path)
})

export const fileQuery = createQueryFamily<GitFileView>('changes.file', (ctx) => {
  const at = splitDiffKey(ctx.key)
  return changesBackend().file(at.root, at.path)
})

const DIFF_KEY_SEP = '\n'

export function diffKey(root: string, path: string): string {
  return `${root}${DIFF_KEY_SEP}${path}`
}

function splitDiffKey(key: string): { root: string; path: string } {
  const at = key.indexOf(DIFF_KEY_SEP)
  if (at < 0) return { root: key, path: '' }
  return { root: key.slice(0, at), path: key.slice(at + DIFF_KEY_SEP.length) }
}

export function diffQueryOf(root: string, path: string): Query<GitDiffView> {
  return diffQuery.get(diffKey(root, path))
}

export function fileQueryOf(root: string, path: string): Query<GitFileView> {
  return fileQuery.get(diffKey(root, path))
}


interface HoldLedger {
  hold(key: string): () => void
  has(key: string): boolean
  keys(): string[]
  clear(): void
}

function createHoldLedger(onFirst?: () => void, onLast?: () => void): HoldLedger {
  const counts = new Map<string, number>()
  let total = 0
  return {
    hold(key) {
      counts.set(key, (counts.get(key) ?? 0) + 1)
      total += 1
      if (total === 1) onFirst?.()
      let released = false
      return () => {
        if (released) return
        released = true
        const left = (counts.get(key) ?? 0) - 1
        if (left > 0) counts.set(key, left)
        else counts.delete(key)
        total = Math.max(0, total - 1)
        if (total === 0) onLast?.()
      }
    },
    has: (key) => counts.has(key),
    keys: () => [...counts.keys()],
    clear() {
      const had = total > 0
      counts.clear()
      total = 0
      if (had) onLast?.()
    },
  }
}

const openRoots = createHoldLedger(
  () => {
    unsubscribeStale ??= changesBackend().watch((repoRoot) => refreshOpenChanges(repoRoot))
  },
  () => {
    unsubscribeStale?.()
    unsubscribeStale = undefined
  },
)

const openDiffs = createHoldLedger()

const openFiles = createHoldLedger()

let unsubscribeStale: (() => void) | undefined

export function refreshOpenChanges(repoRoot: string | null = null): void {
  for (const key of statusQuery.keys()) {
    if (!inRepo(key, repoRoot)) continue
    if (openRoots.has(key)) void statusQuery.get(key).refetch()
    else statusQuery.invalidate(key)
  }
  for (const key of diffQuery.keys()) {
    const at = splitDiffKey(key)
    if (!at.path || !inRepo(at.root, repoRoot)) continue
    if (openDiffs.has(key)) void diffQuery.get(key).refetch()
    else diffQuery.invalidate(key)
  }
  for (const key of fileQuery.keys()) {
    const at = splitDiffKey(key)
    if (!at.path || !inRepo(at.root, repoRoot)) continue
    if (openFiles.has(key)) void fileQuery.get(key).refetch()
    else fileQuery.invalidate(key)
  }
}

function inRepo(workdir: string, repoRoot: string | null): boolean {
  if (repoRoot === null) return true
  const known = statusQuery.keys().includes(workdir) ? statusQuery.get(workdir).get().data?.root : undefined
  if (known !== undefined) return known === repoRoot
  return workdir === repoRoot || workdir.startsWith(`${repoRoot}/`)
}

export function refreshChangesOf(root: string): void {
  void statusQuery.get(root).refetch()
  const prefix = `${root}${DIFF_KEY_SEP}`
  for (const key of fileQuery.keys()) {
    if (!key.startsWith(prefix) || !splitDiffKey(key).path) continue
    if (openFiles.has(key)) void fileQuery.get(key).refetch()
  }
}


export function resetChangesSource(): void {
  statusQuery.reset()
  diffQuery.reset()
  fileQuery.reset()
  openDiffs.clear()
  openFiles.clear()
  openRoots.clear()
}

export function openChangeRoots(): string[] {
  return openRoots.keys()
}

export function isChangesUpkeepLive(): boolean {
  return unsubscribeStale !== undefined
}

export function useChangesLive(root: string): void {
  useEffect(() => {
    if (!root) return
    const release = openRoots.hold(root)
    void statusQuery.get(root).ensure()
    return release
  }, [root])
}

export function useDiffLive(root: string, path: string): void {
  const key = path ? diffKey(root, path) : ''
  useEffect(() => {
    if (!key) return
    const release = openDiffs.hold(key)
    void diffQuery.get(key).ensure()
    return release
  }, [key])
}

export function useFileLive(root: string, path: string): void {
  const key = path ? diffKey(root, path) : ''
  useEffect(() => {
    if (!key) return
    const release = openFiles.hold(key)
    void fileQuery.get(key).ensure()
    return release
  }, [key])
}
