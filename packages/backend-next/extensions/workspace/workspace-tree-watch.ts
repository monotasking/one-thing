import { randomUUID } from 'node:crypto'
import { ContractError } from '@onething/contract/contract-define'
import { WORKSPACE_DIR_WATCHES_MAX, WORKSPACE_DIR_WATCH_SETTLE_MS, type WorkspaceDirListing } from '@onething/contract/workspace'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { absolutePathOf } from './workspace-tree.js'

export type DirListingFn = (dir: string) => Promise<WorkspaceDirListing>

interface WatchedDir {
  readonly stop: () => void
  readonly watchIds: Set<string>
  snapshot: string
  cancelPending: (() => void) | null
  checks: Promise<void>
}

export class WorkspaceDirWatches {
  private readonly dirs = new Map<string, WatchedDir>()
  private readonly dirOfWatch = new Map<string, string>()
  private queue: Promise<unknown> = Promise.resolve()
  private disposed = false

  constructor(
    private readonly api: Pick<ExtensionApi, 'files' | 'clock' | 'log'>,
    private readonly listing: DirListingFn,
    private readonly changed: (dir: string) => void,
  ) {}

  watch(input: string): Promise<{ watchId: string; path: string }> {
    return this.serial(async () => {
      const dir = absolutePathOf(input)
      if (this.dirOfWatch.size >= WORKSPACE_DIR_WATCHES_MAX) throw new ContractError('TOO_MANY_WATCHES', `订着的目录已经有 ${WORKSPACE_DIR_WATCHES_MAX} 个,先退订不用的`, { path: dir })
      const watched = this.dirs.get(dir) ?? (await this.start(dir))
      const watchId = randomUUID()
      watched.watchIds.add(watchId)
      this.dirOfWatch.set(watchId, dir)
      return { watchId, path: dir }
    })
  }

  unwatch(watchId: string): Promise<{ removed: boolean }> {
    return this.serial(async () => {
      const dir = this.dirOfWatch.get(watchId)
      const watched = dir === undefined ? undefined : this.dirs.get(dir)
      if (dir === undefined || watched === undefined) return { removed: false }
      this.dirOfWatch.delete(watchId)
      watched.watchIds.delete(watchId)
      if (watched.watchIds.size === 0) {
        this.drop(dir, watched)
        this.recheckAll()
      }
      return { removed: true }
    })
  }

  dispose(): void {
    this.disposed = true
    for (const [dir, watched] of [...this.dirs]) this.drop(dir, watched)
    this.dirOfWatch.clear()
  }

  private async start(dir: string): Promise<WatchedDir> {
    const stop = this.api.files.watchDir(dir, () => this.schedule(dir))
    const snapshot = await this.listing(dir).then((listing) => JSON.stringify(listing), (err: unknown) => {
      stop()
      throw err
    })
    if (this.disposed) {
      stop()
      throw new Error(`workspace 扩展已经停用,不再订 ${dir}`)
    }
    const watched: WatchedDir = { stop, watchIds: new Set(), snapshot, cancelPending: null, checks: Promise.resolve() }
    this.dirs.set(dir, watched)
    this.recheckAll()
    return watched
  }

  private drop(dir: string, watched: WatchedDir): void {
    watched.stop()
    watched.cancelPending?.()
    watched.cancelPending = null
    this.dirs.delete(dir)
  }

  private recheckAll(): void {
    for (const dir of this.dirs.keys()) this.schedule(dir)
  }

  private schedule(dir: string): void {
    const watched = this.dirs.get(dir)
    if (watched === undefined || watched.cancelPending !== null) return
    watched.cancelPending = this.api.clock.setTimeout(() => {
      watched.cancelPending = null
      watched.checks = watched.checks.then(() => this.check(dir, watched)).catch((err: unknown) => { this.api.log.warn('workspace dir watch check failed', { dir, err }) })
    }, WORKSPACE_DIR_WATCH_SETTLE_MS)
  }

  private async check(dir: string, watched: WatchedDir): Promise<void> {
    const snapshot = await this.listing(dir).then((listing) => JSON.stringify(listing), (err: unknown) => {
      if (err instanceof ContractError) return `error:${err.code}`
      throw err
    })
    if (this.dirs.get(dir) !== watched || snapshot === watched.snapshot) return
    watched.snapshot = snapshot
    this.changed(dir)
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task)
    this.queue = run.catch(() => undefined)
    return run
  }
}
