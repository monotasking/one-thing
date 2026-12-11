import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { workspaceContract, type WorkspaceContract, type WorkspaceDirEntry } from '@onething/contract/workspace'
import type { FilesDirectoryEntry } from '@shared/ipc/files'
import { t } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { revealLocalPath, type LocalPathOutcome } from '../../platform/host'
import { HomePathError, type FileRenameOutcome, type FileStatFacts, type FileTextRead, type FilesBackend } from '../files-backend'
import { extensionOf } from '../file-icons'
import { nextApi, whenNextConnected } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


export type NextFilesFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextFilesDeps {
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
  readonly stream: () => NextFilesFeed
  readonly revealLocal: (path: string) => Promise<LocalPathOutcome>
}

const DEFAULT_DEPS: NextFilesDeps = {
  workspace: () => nextApi(workspaceContract),
  stream: nextStream,
  revealLocal: revealLocalPath,
}

const RENAME_ERRORS: Partial<Record<string, MessageKey>> = {
  TARGET_EXISTS: 'files.renameExists',
  INVALID_NAME: 'files.renameInvalid',
  PATH_SENSITIVE: 'files.renameSensitive',
  PATH_NOT_FOUND: 'files.renameMissing',
}

const PICTURE_FALLBACK_CODES: ReadonlySet<string> = new Set(['NOT_AN_IMAGE', 'TOO_LARGE'])

function codeOf(error: unknown): string | undefined {
  return error instanceof ContractError ? error.code : undefined
}

export function failureText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const code = codeOf(error)
  return code ? `${code}: ${message}` : message
}

export function treeEntryOf(entry: WorkspaceDirEntry): FilesDirectoryEntry {
  return {
    name: entry.name,
    path: entry.path,
    type: entry.kind === 'directory' ? 'directory' : 'file',
    ...(entry.bytes === null ? {} : { size: entry.bytes }),
    ...(entry.modifiedMs === null ? {} : { mtimeMs: entry.modifiedMs }),
  }
}

export function underHome(home: string, path: string): string {
  const rest = path.slice(1).replace(/\\/g, '/').replace(/^\/+/, '')
  const base = home.length > 1 ? home.replace(/\/+$/, '') : home
  if (!rest) return base
  return base === '/' ? `/${rest}` : `${base}/${rest}`
}

interface DirWatch {
  readonly listeners: Set<() => void>
  watchId: string | null
  answered: string | null
  generation: number
}

export class NextFilesBackend implements FilesBackend {
  readonly #deps: NextFilesDeps
  readonly #watches = new Map<string, DirWatch>()
  #home: Promise<string> | undefined
  #offFeed: (() => void) | undefined

  constructor(deps: Partial<NextFilesDeps> = {}) {
    this.#deps = { ...DEFAULT_DEPS, ...deps }
  }

  async listDir(path: string): Promise<FilesDirectoryEntry[]> {
    try {
      const listing = await (await this.#deps.workspace()).queries.listDir({ path })
      return listing.entries.map(treeEntryOf)
    } catch (error) {
      throw new Error(failureText(error))
    }
  }

  async stat(path: string): Promise<FileStatFacts> {
    try {
      const stat = await (await this.#deps.workspace()).queries.stat({ path })
      return { path: stat.path, type: stat.kind === 'directory' ? 'directory' : 'file', size: stat.bytes, mtimeMs: stat.modifiedMs }
    } catch (error) {
      throw new Error(failureText(error))
    }
  }

  async resolveHome(path: string): Promise<string> {
    let home: string
    try {
      home = await this.#homePath()
    } catch (error) {
      throw new HomePathError(failureText(error))
    }
    return underHome(home, path)
  }

  async homeDir(): Promise<string | null> {
    return this.#homePath().catch(() => null)
  }

  async readText(path: string, maxBytes: number): Promise<FileTextRead> {
    try {
      const read = await (await this.#deps.workspace()).queries.readFile({ path, maxBytes })
      return { ok: true, content: read.text ?? '', size: read.bytes, isBinary: read.binary, mtimeMs: read.modifiedMs }
    } catch (error) {
      return { ok: false, error: failureText(error) }
    }
  }

  async reveal(path: string): Promise<void> {
    const outcome = await this.#deps.revealLocal(path)
    if (outcome.ok) return
    throw new Error(outcome.reason === 'failed' ? outcome.error : 'this client cannot reveal files')
  }

  async rename(path: string, name: string): Promise<FileRenameOutcome> {
    try {
      const done = await (await this.#deps.workspace()).commands.rename({ path, name })
      return { ok: true, path: done.path }
    } catch (error) {
      const code = codeOf(error)
      const key = code ? RENAME_ERRORS[code] : undefined
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, error: key ? t(key, { name }) : detail, detail: key ? detail : undefined }
    }
  }

  async pictureSource(path: string): Promise<string | null> {
    const workspace = await this.#deps.workspace()
    try {
      if (extensionOf(path.slice(path.lastIndexOf('/') + 1)) === 'svg') {
        const read = await workspace.queries.readFile({ path })
        if (read.binary || read.text === null || read.truncated) return null
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(read.text)}`
      }
      const image = await workspace.queries.readImage({ path })
      return `data:${image.mime};base64,${image.data}`
    } catch (error) {
      const code = codeOf(error)
      if (code && PICTURE_FALLBACK_CODES.has(code)) return null
      throw new Error(failureText(error))
    }
  }

  async mediaSource(path: string): Promise<string | null> {
    if (typeof URL.createObjectURL !== 'function') return null
    const { baseUrl, token } = await whenNextConnected()
    const response = await fetch(`${baseUrl}/api/workspace/media?path=${encodeURIComponent(path)}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      cache: 'no-store',
    })
    if (!response.ok) return null
    return URL.createObjectURL(await response.blob())
  }

  watchDir(path: string, onChange: () => void): () => void {
    this.#follow()
    let watch = this.#watches.get(path)
    if (!watch) {
      watch = { listeners: new Set(), watchId: null, answered: null, generation: 0 }
      this.#watches.set(path, watch)
      void this.#subscribe(path, watch)
    }
    const held = watch
    held.listeners.add(onChange)
    return () => {
      if (!held.listeners.delete(onChange) || held.listeners.size > 0) return
      if (this.#watches.get(path) === held) this.#watches.delete(path)
      held.generation += 1
      const id = held.watchId
      held.watchId = null
      held.answered = null
      if (id) void this.#unwatch(id)
    }
  }

  dispose(): void {
    this.#offFeed?.()
    this.#offFeed = undefined
    for (const watch of this.#watches.values()) {
      watch.generation += 1
      if (watch.watchId) void this.#unwatch(watch.watchId)
    }
    this.#watches.clear()
  }

  #homePath(): Promise<string> {
    if (!this.#home) {
      const asking = this.#deps.workspace().then((workspace) => workspace.queries.home({})).then((answer) => answer.path)
      this.#home = asking
      asking.catch(() => {
        if (this.#home === asking) this.#home = undefined
      })
    }
    return this.#home
  }

  #follow(): void {
    if (this.#offFeed) return
    const stream = this.#deps.stream()
    const offs = [
      stream.onSignal('workspace.dirChanged', (payload) => {
        const parsed = workspaceContract.signals['workspace.dirChanged'].payload.safeParse(payload)
        if (!parsed.success) return
        for (const watch of this.#watches.values()) if (watch.answered === parsed.data.path) notify(watch)
      }),
      stream.onReady(({ first }) => {
        if (first) return
        for (const [path, watch] of this.#watches) void this.#subscribe(path, watch)
      }),
    ]
    this.#offFeed = () => {
      for (const off of offs) off()
    }
  }

  async #subscribe(path: string, watch: DirWatch): Promise<void> {
    watch.generation += 1
    const generation = watch.generation
    const previous = watch.watchId
    let answer: { watchId: string; path: string } | null = null
    try {
      answer = await (await this.#deps.workspace()).commands.watchDir({ path })
    } catch {
      answer = null
    }
    if (watch.generation !== generation || this.#watches.get(path) !== watch) {
      if (answer) void this.#unwatch(answer.watchId)
      return
    }
    watch.watchId = answer?.watchId ?? null
    watch.answered = answer?.path ?? null
    if (previous && previous !== watch.watchId) void this.#unwatch(previous)
    notify(watch)
  }

  async #unwatch(watchId: string): Promise<void> {
    try {
      await (await this.#deps.workspace()).commands.unwatchDir({ watchId })
    } catch {
    }
  }
}

function notify(watch: DirWatch): void {
  for (const listener of [...watch.listeners]) {
    try {
      listener()
    } catch {
    }
  }
}
