import { constants, promises as fs, type Dirent } from 'node:fs'
import path from 'node:path'
import { watch, type ChokidarOptions, type FSWatcher } from 'chokidar'

export type FileKind = 'file' | 'directory' | 'symlink' | 'other'

export interface DirEntry {
  readonly name: string
  readonly kind: FileKind
}

export interface FileStat {
  readonly kind: Exclude<FileKind, 'symlink'>
  readonly bytes: number
  readonly modifiedMs: number
}

export interface FileHead {
  readonly bytes: Buffer
  readonly totalBytes: number
}

export type RenameOutcome =
  | { readonly result: 'renamed' | 'source-missing' | 'target-exists' }
  | { readonly result: 'failed'; readonly reason: string }

export interface FileAccess {
  readText(file: string, options?: { readonly limitBytes?: number }): Promise<string | null>
  readBytes(file: string, limitBytes: number): Promise<Buffer | null>
  readHead(file: string, limitBytes: number): Promise<FileHead | null>
  list(dir: string): Promise<DirEntry[] | null>
  stat(file: string): Promise<FileStat | null>
  realpath(file: string): Promise<string | null>
  watch(file: string, onChange: () => void): () => void
  watchDir(dir: string, onChange: () => void): () => void
  rename(from: string, to: string): Promise<RenameOutcome>
  makeFreshDir(parent: string, name: string): Promise<string>
  snapshotDir(from: string, to: string, linked: readonly string[]): Promise<void>
}

const sameNameIgnoringCase = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

const RECHECK_AFTER_CHURN_MS = 100
const MISSING = 'missing'
const CHANGED_WHILE_ARMING = 'changed-while-arming'

type WatchShape = 'file' | 'directory'

interface TargetState {
  readonly key: string
  readonly newestMs: number
}

interface LiveWatch {
  readonly target: string
  readonly shape: WatchShape
  seen: Promise<string>
  readonly restart: () => void
  readonly notify: () => void
}

async function stateOf(target: string, shape: WatchShape): Promise<TargetState> {
  const stat = await fs.stat(target).catch(() => null)
  if (stat === null) return { key: MISSING, newestMs: 0 }
  const own = `${stat.ino}:${stat.size}:${stat.mtimeMs}`
  if (shape === 'file' || !stat.isDirectory()) return { key: own, newestMs: stat.mtimeMs }
  const entries = await fs.readdir(target, { withFileTypes: true }).catch(() => [])
  const children = await Promise.all(entries.map(async (entry) => {
    if (!entry.isFile()) return { key: `${entry.name}/`, newestMs: 0 }
    const child = await fs.stat(path.join(target, entry.name)).catch(() => null)
    return { key: `${entry.name}:${child?.size}:${child?.mtimeMs}`, newestMs: child?.mtimeMs ?? 0 }
  }))
  return {
    key: [own, ...children.map((child) => child.key).sort()].join('|'),
    newestMs: Math.max(stat.mtimeMs, ...children.map((child) => child.newestMs)),
  }
}

class WatchChurn {
  private readonly live = new Set<LiveWatch>()
  private timer: NodeJS.Timeout | null = null
  private checks: Promise<void> = Promise.resolve()

  add(watch: LiveWatch): void {
    this.live.add(watch)
    this.touch()
  }

  delete(watch: LiveWatch): void {
    this.live.delete(watch)
    this.touch()
  }

  touch(): void {
    if (this.timer !== null) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.checks = this.checks.then(() => this.recheck()).catch(() => undefined)
    }, RECHECK_AFTER_CHURN_MS)
    this.timer.unref()
  }

  private async recheck(): Promise<void> {
    await Promise.all([...this.live].map(async (watch) => {
      const before = await watch.seen
      const now = stateOf(watch.target, watch.shape).then((state) => state.key)
      watch.seen = now
      const after = await now
      if (after === before || !this.live.has(watch)) return
      if (before === MISSING) watch.restart()
      watch.notify()
    }))
  }
}

function watchPath(churn: WatchChurn, target: string, shape: WatchShape, options: ChokidarOptions, onChange: () => void): () => void {
  const startedAt = Date.now()
  const state = { stopped: false }
  const notify = (): void => { if (!state.stopped) onChange() }
  const start = (): FSWatcher => {
    const watcher = watch(target, { ...options, persistent: false, ignoreInitial: true })
    watcher.on('all', notify)
    watcher.on('error', () => {})
    return watcher
  }
  const handle = { watcher: start() }
  const live: LiveWatch = {
    target,
    shape,
    seen: stateOf(target, shape).then((initial) => (initial.newestMs >= startedAt ? CHANGED_WHILE_ARMING : initial.key)),
    notify,
    restart: () => {
      const previous = handle.watcher
      handle.watcher = start()
      void previous.close()
      churn.touch()
    },
  }
  churn.add(live)
  return () => {
    state.stopped = true
    churn.delete(live)
    void handle.watcher.close()
  }
}

function deeperThanOneLevel(dir: string): (candidate: string) => boolean {
  return (candidate) => {
    const relative = path.relative(dir, candidate)
    return relative !== '' && !relative.startsWith('..') && relative.includes(path.sep)
  }
}

function kindOf(entry: Pick<Dirent, 'isFile' | 'isDirectory' | 'isSymbolicLink'>): FileKind {
  if (entry.isSymbolicLink()) return 'symlink'
  if (entry.isFile()) return 'file'
  if (entry.isDirectory()) return 'directory'
  return 'other'
}

async function makeDirNamed(parent: string, name: string, attempt: number): Promise<string> {
  const dir = path.join(parent, attempt === 1 ? name : `${name} ${attempt}`)
  try {
    await fs.mkdir(dir)
    return dir
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    return makeDirNamed(parent, name, attempt + 1)
  }
}

const nodeWatchChurn = new WatchChurn()

export const nodeFileAccess: FileAccess = {
  async readBytes(file, limitBytes) {
    const stat = await fs.stat(file).catch(() => null)
    if (stat === null || !stat.isFile()) return null
    const buffer = stat.size > limitBytes ? null : await fs.readFile(file).catch(() => null)
    const bytes = buffer?.length ?? stat.size
    if (bytes > limitBytes) throw new Error(`${path.basename(file)} 有 ${bytes} 字节,超过上限 ${limitBytes} 字节`)
    return buffer
  },
  async readHead(file, limitBytes) {
    const handle = await fs.open(file, 'r').catch(() => null)
    if (handle === null) return null
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) return null
      const buffer = Buffer.alloc(Math.min(stat.size, limitBytes))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return { bytes: buffer.subarray(0, bytesRead), totalBytes: stat.size }
    } finally {
      await handle.close()
    }
  },
  async list(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => null)
    return entries === null ? null : entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }))
  },
  async stat(file) {
    const stat = await fs.stat(file).catch(() => null)
    if (stat === null) return null
    const kind = kindOf(stat)
    return { kind: kind === 'symlink' ? 'other' : kind, bytes: stat.size, modifiedMs: stat.mtimeMs }
  },
  async realpath(file) {
    return fs.realpath(file).catch(() => null)
  },
  async readText(file, options = {}) {
    let buffer: Buffer
    try {
      buffer = await fs.readFile(file)
    } catch {
      return null
    }
    const limit = options.limitBytes
    if (limit === undefined || buffer.length <= limit) return buffer.toString('utf8')
    return `${buffer.subarray(0, limit).toString('utf8').replace(/�+$/, '')}\n[截断:共 ${buffer.length} 字节,只给前 ${limit} 字节]`
  },
  watch(file, onChange) {
    return watchPath(nodeWatchChurn, file, 'file', {}, onChange)
  },
  watchDir(dir, onChange) {
    return watchPath(nodeWatchChurn, dir, 'directory', { ignored: deeperThanOneLevel(path.resolve(dir)) }, onChange)
  },
  async rename(from, to) {
    const source = await fs.lstat(from).catch(() => null)
    if (source === null) return { result: 'source-missing' }
    const existing = await fs.lstat(to).catch(() => null)
    const caseOnly = existing !== null && existing.ino === source.ino && existing.dev === source.dev && path.dirname(from) === path.dirname(to) && sameNameIgnoringCase(path.basename(from), path.basename(to))
    if (existing !== null && !caseOnly) return { result: 'target-exists' }
    try {
      await fs.rename(from, to)
      return { result: 'renamed' }
    } catch (err) {
      return { result: 'failed', reason: err instanceof Error ? err.message : String(err) }
    }
  },
  async makeFreshDir(parent, name) {
    await fs.mkdir(parent, { recursive: true })
    return makeDirNamed(parent, name, 1)
  },
  async snapshotDir(from, to, linked) {
    const skipped = new Set(linked.map((name) => path.join(from, name)))
    await fs.rm(to, { recursive: true, force: true })
    await fs.cp(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (source) => source === from || !(skipped.has(source) || path.basename(source).startsWith('.')) })
    for (const source of skipped) {
      if (await fs.stat(source).catch(() => null) !== null) await fs.symlink(source, path.join(to, path.basename(source)))
    }
  },
}
