import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import type { FileSearchEntry, FilesDirectoryEntry } from '@shared/ipc/files'
import { useExposeStore } from '../expose/store'
import type { SessionSummary } from '../expose/types'
import { notify } from '../services/notify'
import { t } from '../i18n'
import { filesPort } from './files-port'
import { canRunClientActions } from '../platform/host'
import { createMutation, createQueryFamily } from './kernel'
import type { Mutation, QuerySnapshot } from './kernel'
import { swapSpace, type PerSpaceSpec } from '../workspace/per-space'
import { useSessionsSource } from './sessions-source'
import { chooseBackend } from './backends'
import { HomePathError } from './files-backend'
import type { FilesBackend, FileStatFacts } from './files-backend'
import { legacyFilesBackend } from './files-backend-legacy'
import { NextFilesBackend } from './next/files-next'


export const FILE_SEARCH_LIMIT = 40


export function sessionCwdOf(
  sessions: readonly SessionSummary[],
  sessionId: string,
): string | null {
  if (!sessionId) return null
  return sessions.find((session) => session.id === sessionId)?.projectId ?? null
}

export function useSessionCwd(): string | null {
  const sessionId = useExposeStore((st) => st.envSessionId)
  const sessions = useSessionsSource((st) => st.sessions)
  return useMemo(() => sessionCwdOf(sessions, sessionId), [sessions, sessionId])
}

export type FileFailure = 'denied' | 'missing' | 'failed'

export function classifyFileFailure(error: string | undefined): FileFailure {
  const text = (error ?? '').toLowerCase()
  if (!text) return 'failed'
  if (text.includes('permission denied') || text.includes('eacces') || text.includes('eperm')) {
    return 'denied'
  }
  if (text.includes('sandbox root')) return 'denied'
  if (text.includes('not found') || text.includes('enoent')) return 'missing'
  const code = /^([a-z_]+):/.exec(text)?.[1] ?? ''
  if (code.endsWith('_unreadable') || code.endsWith('_sensitive')) return 'denied'
  if (code.endsWith('_not_found')) return 'missing'
  return 'failed'
}

export function isUnder(path: string, root: string): boolean {
  if (path === root) return true
  const base = root.endsWith('/') ? root : `${root}/`
  return path.startsWith(base)
}


export function isHomeRelativePath(path: string): boolean {
  return path === '~' || path.startsWith('~/') || path.startsWith('~\\')
}

export { HomePathError }

export function homePathFailureText(error: unknown): string | undefined {
  if (error instanceof HomePathError) return error.backendError
  return error instanceof Error ? error.message : undefined
}

export async function resolveHomePath(path: string): Promise<string> {
  if (!isHomeRelativePath(path)) return path
  return filesBackend().resolveHome(path)
}

export function baseNameOf(path: string): string {
  const trimmed = path.endsWith('/') && path.length > 1 ? path.slice(0, -1) : path
  const at = trimmed.lastIndexOf('/')
  return at < 0 ? trimmed : trimmed.slice(at + 1) || trimmed
}

export { langOfPath } from './languages'


export function formatMtime(mtimeMs: number | undefined, lang: 'zh' | 'en'): string | null {
  if (mtimeMs === undefined || !Number.isFinite(mtimeMs) || mtimeMs <= 0) return null
  const date = new Date(mtimeMs)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}


export interface Crumb {
  name: string
  path: string
}

export function breadcrumbsOf(root: string | null): Crumb[] {
  if (!root) return []
  const trimmed = root.endsWith('/') && root.length > 1 ? root.slice(0, -1) : root
  const crumbs: Crumb[] = []
  let at = ''
  for (const part of trimmed.split('/')) {
    if (!part) continue
    at = `${at}/${part}`
    crumbs.push({ name: part, path: at })
  }
  return crumbs
}


export interface DirState {
  phase: 'initial' | 'ready'
  inflight: boolean
  entries: readonly FilesDirectoryEntry[]
  error?: string
}

export type TreeRow =
  | {
      kind: 'entry'
      path: string
      name: string
      type: 'file' | 'directory'
      depth: number
      expanded: boolean
    }
  | {
      kind: 'skeleton'
      id: string
      depth: number
      bar: 1 | 2
    }
  | {
      kind: 'note'
      id: string
      dir: string
      depth: number
      note: 'empty' | FileFailure
      error?: string
    }

export function flattenTree(
  root: string | null,
  dirs: Readonly<Record<string, DirState>>,
  expanded: Readonly<Record<string, true>>,
): TreeRow[] {
  if (!root) return []
  const rows: TreeRow[] = []
  const seen = new Set<string>()
  const walk = (dir: string, depth: number): void => {
    if (seen.has(dir)) return
    seen.add(dir)
    const state = dirs[dir]
    if (!state || (state.phase === 'initial' && !state.error)) {
      rows.push({ kind: 'skeleton', id: `${dir}:skel:1`, depth, bar: 1 })
      rows.push({ kind: 'skeleton', id: `${dir}:skel:2`, depth, bar: 2 })
      return
    }
    if (state.error) {
      rows.push({
        kind: 'note',
        id: `${dir}:error`,
        dir,
        depth,
        note: classifyFileFailure(state.error),
        error: state.error,
      })
    }
    if (state.phase === 'initial') return
    if (state.entries.length === 0) {
      if (!state.error) {
        rows.push({ kind: 'note', id: `${dir}:empty`, dir, depth, note: 'empty' })
      }
      return
    }
    for (const entry of state.entries) {
      const open = entry.type === 'directory' && expanded[entry.path] === true
      rows.push({
        kind: 'entry',
        path: entry.path,
        name: entry.name,
        type: entry.type,
        depth,
        expanded: open,
      })
      if (open) walk(entry.path, depth + 1)
    }
  }
  walk(root, 0)
  return rows
}


export const FILES_ROW_H = 27

export const FILES_ROW_BUFFER = 8

export interface RowWindow {
  start: number
  end: number
  padTop: number
  padBottom: number
}

export function rowWindow(
  total: number,
  scrollTop: number,
  viewportH: number,
  rowH: number = FILES_ROW_H,
  buffer: number = FILES_ROW_BUFFER,
): RowWindow {
  if (total <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 }
  if (viewportH <= 0 || rowH <= 0) {
    return { start: 0, end: total, padTop: 0, padBottom: 0 }
  }
  const top = Math.max(0, scrollTop)
  const first = Math.floor(top / rowH)
  const visible = Math.ceil(viewportH / rowH) + 1
  const start = Math.max(0, first - buffer)
  const end = Math.min(total, first + visible + buffer)
  return {
    start,
    end: Math.max(start, end),
    padTop: start * rowH,
    padBottom: Math.max(0, (total - Math.max(start, end)) * rowH),
  }
}



export type DetailStatus = 'loading' | 'ready' | 'error'

export interface FileDetailState {
  path: string
  name: string
  type: 'file' | 'directory'
  status: DetailStatus
  size?: number
  mtimeMs?: number
  failure?: FileFailure
  error?: string
}

export type { FileStatFacts }


const builtNextFiles: { current?: NextFilesBackend } = {}

const legacyFiles = (): FilesBackend => legacyFilesBackend
const nextFiles = (): FilesBackend => {
  builtNextFiles.current = new NextFilesBackend()
  return builtNextFiles.current
}

export function filesBackend(): FilesBackend {
  return chooseBackend({ legacy: legacyFiles, next: nextFiles })
}

export function canRenameFiles(): boolean {
  return filesBackend().rename !== undefined
}

export function canSaveFiles(): boolean {
  return filesBackend().save !== undefined
}


const NO_ENTRIES: readonly FilesDirectoryEntry[] = []

function sameEntries(a: readonly FilesDirectoryEntry[], b: readonly FilesDirectoryEntry[]): boolean {
  if (a.length !== b.length) return false
  return a.every((x, i) => x.name === b[i].name && x.path === b[i].path && x.type === b[i].type)
}

export const dirsQuery = createQueryFamily<FilesDirectoryEntry[]>(
  'files.dir',
  (ctx) => filesBackend().listDir(ctx.key),
  { equals: sameEntries },
)

export const detailQuery = createQueryFamily<FileStatFacts>('files.detail', (ctx) => filesBackend().stat(ctx.key))

export function revealKey(path: string): string {
  return `reveal:${path}`
}

class ClientCannotRevealError extends Error {
  constructor() {
    super('this client cannot reveal files')
    this.name = 'ClientCannotRevealError'
  }
}

export const revealMutation: Mutation<string, void> = createMutation<string, void>('files.reveal', {
  key: revealKey,
  run: async (path) => {
    if (!canRunClientActions()) throw new ClientCannotRevealError()
    await filesBackend().reveal(path)
  },
  onError: (error, path) => {
    if (error instanceof ClientCannotRevealError) {
      notify({ level: 'warn', source: 'files.reveal', title: t('host.clientCannotOpenLocal'), body: path })
      return
    }
    notify({
      level: 'error',
      source: 'files.reveal',
      title: t('files.revealFailed'),
      body: path,
      ...(error.message ? { detail: error.message } : {}),
    })
  },
})


export function renameKey(path: string): string {
  return `rename:${path}`
}

export function parentDirOf(path: string): string {
  const at = path.lastIndexOf('/')
  return at <= 0 ? '/' : path.slice(0, at)
}

export function renamedPathOf(path: string, name: string): string {
  const parent = parentDirOf(path)
  return parent === '/' ? `/${name}` : `${parent}/${name}`
}

export interface FileRenameInput {
  path: string
  name: string
}

class FileRenameError extends Error {
  readonly detail: string | undefined
  constructor(message: string, detail: string | undefined) {
    super(message)
    this.name = 'FileRenameError'
    this.detail = detail
  }
}

export const renameMutation: Mutation<FileRenameInput, string> = createMutation<FileRenameInput, string>('files.rename', {
  key: (input) => renameKey(input.path),
  optimistic: (input) => {
    if (renameCollidesHere(input)) return
    const next = renamedPathOf(input.path, input.name)
    return dirsQuery.get(parentDirOf(input.path)).patch((prev) =>
      prev?.map((entry) => (entry.path === input.path ? { ...entry, name: input.name, path: next } : entry)),
    )
  },
  run: async (input) => {
    const backend = filesBackend()
    if (!backend.rename) throw new FileRenameError(t('files.renameFailed'), undefined)
    const outcome = await backend.rename(input.path, input.name)
    if (!outcome.ok) throw new FileRenameError(outcome.error, outcome.detail)
    return outcome.path
  },
  settle: (_renamed, input) => {
    useFilesSource.setState((st) => {
      const kept: Record<string, true> = {}
      for (const path of Object.keys(st.expanded)) if (!isUnder(path, input.path)) kept[path] = true
      return Object.keys(kept).length === Object.keys(st.expanded).length ? st : { expanded: kept }
    })
    void dirsQuery.get(parentDirOf(input.path)).refetch()
  },
  onError: (error, input) => {
    const detail = error instanceof FileRenameError ? error.detail : undefined
    notify({
      level: 'error',
      source: 'files.rename',
      title: t('files.renameFailed'),
      body: error.message || input.path,
      ...(detail ? { detail } : {}),
    })
  },
})

export function renameCollidesHere(input: FileRenameInput): boolean {
  const next = renamedPathOf(input.path, input.name)
  return dirsQuery.get(parentDirOf(input.path)).get().data?.some((entry) => entry.path === next) === true
}


const dirWatches = new Map<string, { count: number; off: () => void }>()

function holdDirWatch(path: string): () => void {
  let held = dirWatches.get(path)
  if (!held) {
    const backend = filesBackend()
    if (!backend.watchDir) return () => {}
    held = { count: 0, off: backend.watchDir(path, () => dirsQuery.get(path).invalidate()) }
    dirWatches.set(path, held)
  }
  const mine = held
  mine.count += 1
  let released = false
  return () => {
    if (released) return
    released = true
    mine.count -= 1
    if (mine.count > 0) return
    queueMicrotask(() => {
      if (mine.count > 0 || dirWatches.get(path) !== mine) return
      dirWatches.delete(path)
      mine.off()
    })
  }
}

function releaseAllDirWatches(): void {
  for (const held of dirWatches.values()) held.off()
  dirWatches.clear()
}


export type RootStatus = 'idle' | 'loading' | 'ready' | 'error'
export type SearchStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface FilesSourceState {
  root: string | null
  rootStatus: RootStatus
  rootOrigin: 'session' | 'home' | 'manual'
  rootError?: string
  expanded: Record<string, true>
  detailTarget: { path: string; name: string; type: 'file' | 'directory' } | null
  searchStatus: SearchStatus
  searchHits: FileSearchEntry[]
  searchQuery: string
  searchLimit: number
  searchError?: string
  byWorkspace: Record<string, { expanded: Record<string, true> }>

  setRoot(cwd: string | null): Promise<void>
  navigateRoot(path: string): Promise<void>
  toggleDir(path: string): Promise<void>
  collapseAll(root?: string): void
  retryDir(path: string): Promise<void>
  refresh(root?: string): Promise<void>
  openDetail(entry: { path: string; name: string; type: 'file' | 'directory' }): Promise<void>
  closeDetail(): void
  searchFiles(query: string, cwd: string | null, limit?: number): Promise<void>
  reset(): void
}

const EMPTY: Pick<
  FilesSourceState,
  | 'root'
  | 'rootStatus'
  | 'rootOrigin'
  | 'rootError'
  | 'expanded'
  | 'detailTarget'
  | 'searchStatus'
  | 'searchHits'
  | 'searchQuery'
  | 'searchLimit'
  | 'searchError'
> = {
  root: null,
  rootStatus: 'idle',
  rootOrigin: 'session',
  rootError: undefined,
  expanded: {},
  detailTarget: null,
  searchStatus: 'idle',
  searchHits: [],
  searchQuery: '',
  searchLimit: 0,
  searchError: undefined,
}

let resetFilesRootGate: () => void = () => {}

const FILES_PER_SPACE: PerSpaceSpec<FilesSourceState, { expanded: Record<string, true> }> = {
  pick: (st) => ({ expanded: st.expanded }),
  factory: () => ({ expanded: {} }),
}

export const useFilesSource = create<FilesSourceState>()((set, get) => {
  let rootToken = 0
  let searchToken = 0
  let lastCwd: string | null | undefined
  resetFilesRootGate = () => {
    rootToken += 1
    searchToken += 1
    lastCwd = undefined
  }

  return {
    ...EMPTY,
    byWorkspace: {},

    setRoot: async (cwd) => {
      if (lastCwd === cwd && get().rootStatus !== 'idle') return
      lastCwd = cwd
      const token = ++rootToken
      dirsQuery.reset()
      set({
        ...EMPTY,
        rootStatus: 'loading',
        rootOrigin: cwd ? 'session' : 'home',
        searchStatus: get().searchStatus,
        searchHits: get().searchHits,
        searchQuery: get().searchQuery,
        searchLimit: get().searchLimit,
        searchError: get().searchError,
      })

      let root = cwd
      if (!root) {
        try {
          root = await resolveHomePath('~')
        } catch (error) {
          if (rootToken !== token) return
          set({ rootStatus: 'error', rootError: homePathFailureText(error) })
          return
        }
      }
      if (rootToken !== token) return
      set({ root, rootStatus: 'ready' })
      await dirsQuery.get(root).ensure()
    },

    navigateRoot: async (path) => {
      if (!path || get().root === path) return
      const token = ++rootToken
      lastCwd = path
      dirsQuery.reset()
      set({
        ...EMPTY,
        root: path,
        rootStatus: 'ready',
        rootOrigin: 'manual',
        searchStatus: get().searchStatus,
        searchHits: get().searchHits,
        searchQuery: get().searchQuery,
        searchLimit: get().searchLimit,
        searchError: get().searchError,
      })
      if (rootToken !== token) return
      await dirsQuery.get(path).ensure()
    },

    toggleDir: async (path) => {
      const open = get().expanded[path] === true
      if (open) {
        set((st) => {
          const next = { ...st.expanded }
          delete next[path]
          return { expanded: next }
        })
        return
      }
      set((st) => ({ expanded: { ...st.expanded, [path]: true } }))
      await dirsQuery.get(path).ensure()
    },

    collapseAll: (root) => {
      if (!root) {
        set({ expanded: {} })
        return
      }
      set((st) => {
        const next: Record<string, true> = {}
        for (const path of Object.keys(st.expanded)) {
          if (!isUnder(path, root)) next[path] = true
        }
        return Object.keys(next).length === Object.keys(st.expanded).length ? st : { expanded: next }
      })
    },

    retryDir: async (path) => {
      await dirsQuery.get(path).refetch()
    },

    refresh: async (only) => {
      const { root: sessionRoot, expanded } = get()
      const root = only ?? sessionRoot
      if (!root) return
      const onScreen = [root, ...Object.keys(expanded).filter((path) => isUnder(path, root))]
      const shown = new Set(onScreen)
      for (const key of dirsQuery.keys()) {
        if (!shown.has(key) && isUnder(key, root)) dirsQuery.invalidate(key)
      }
      await Promise.all(onScreen.map((path) => dirsQuery.get(path).refetch()))
    },

    openDetail: async (entry) => {
      set({ detailTarget: entry })
      await detailQuery.get(entry.path).refetch()
    },

    closeDetail: () => {
      set({ detailTarget: null })
    },

    searchFiles: async (query, cwd, limit = FILE_SEARCH_LIMIT) => {
      const q = query.trim()
      const token = ++searchToken
      if (!q) {
        set({
          searchStatus: 'idle',
          searchHits: [],
          searchQuery: '',
          searchLimit: 0,
          searchError: undefined,
        })
        return
      }
      set({ searchStatus: 'loading' })
      const port = await filesPort()
      const response = await port.list({
        ...(cwd ? { cwd } : {}),
        query: q,
        limit,
      })
      if (searchToken !== token) return
      if (!response.success) {
        const sameQuestion = get().searchQuery === q
        set({
          searchStatus: 'error',
          ...(sameQuestion ? {} : { searchHits: [], searchLimit: 0 }),
          searchQuery: q,
          searchError: response.error,
        })
        return
      }
      const entries: FileSearchEntry[] =
        response.entries ?? response.files.map((path) => ({ path, type: 'file' as const }))
      set({
        searchStatus: 'ready',
        searchHits: entries,
        searchQuery: q,
        searchLimit: limit,
        searchError: undefined,
      })
    },

    reset: () => {
      resetFilesRootGate()
      releaseAllDirWatches()
      dirsQuery.reset()
      detailQuery.reset()
      revealMutation.reset()
      renameMutation.reset()
      set({ ...EMPTY, byWorkspace: {} })
    },
  }
})


export function useDirStates(paths: readonly string[]): Readonly<Record<string, DirState>> {
  const key = paths.join('\n')
  const ids = useMemo(() => (key ? key.split('\n') : []), [key])
  const cache = useRef<{
    key: string | null
    seen: Map<string, { snap: QuerySnapshot<FilesDirectoryEntry[]>; state: DirState }>
    value: Readonly<Record<string, DirState>>
  }>({ key: null, seen: new Map(), value: {} })

  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = ids.map((id) => dirsQuery.get(id).subscribe(listener))
      const watches = ids.map(holdDirWatch)
      return () => {
        for (const off of offs) off()
        for (const release of watches) release()
      }
    },
    [ids],
  )

  const snapshot = useCallback(() => {
    const held = cache.current
    const seen = new Map<string, { snap: QuerySnapshot<FilesDirectoryEntry[]>; state: DirState }>()
    let changed = held.key !== key
    for (const id of ids) {
      const snap = dirsQuery.get(id).get()
      const before = held.seen.get(id)
      if (before && before.snap === snap) {
        seen.set(id, before)
        continue
      }
      changed = true
      seen.set(id, { snap, state: dirStateOf(snap) })
    }
    if (!changed) return held.value
    const value: Record<string, DirState> = {}
    for (const [id, entry] of seen) value[id] = entry.state
    cache.current = { key, seen, value }
    return value
  }, [ids, key])

  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

function dirStateOf(snap: QuerySnapshot<FilesDirectoryEntry[]>): DirState {
  return {
    phase: snap.phase,
    inflight: snap.inflight,
    entries: snap.data ?? NO_ENTRIES,
    ...(snap.error ? { error: snap.error } : {}),
  }
}

export function dirStateAt(path: string): DirState {
  return dirStateOf(dirsQuery.get(path).get())
}

export function useFileDetail(): FileDetailState | null {
  const target = useFilesSource((st) => st.detailTarget)
  const query = useMemo(() => detailQuery.get(target?.path ?? ''), [target?.path])
  const subscribe = useCallback((listener: () => void) => query.subscribe(listener), [query])
  const read = useCallback(() => query.get(), [query])
  const snap = useSyncExternalStore(subscribe, read, read)
  return useMemo(() => (target ? projectDetail(target, snap) : null), [target, snap])
}

export function currentFileDetail(): FileDetailState | null {
  const target = useFilesSource.getState().detailTarget
  return target ? projectDetail(target, detailQuery.get(target.path).get()) : null
}

function projectDetail(
  target: { path: string; name: string; type: 'file' | 'directory' },
  snap: QuerySnapshot<FileStatFacts>,
): FileDetailState {
  const failed = snap.error
    ? { failure: classifyFileFailure(snap.error), error: snap.error }
    : undefined
  if (snap.data) {
    return {
      ...target,
      path: snap.data.path,
      type: snap.data.type ?? target.type,
      status: 'ready',
      ...(snap.data.size === undefined ? {} : { size: snap.data.size }),
      ...(snap.data.mtimeMs === undefined ? {} : { mtimeMs: snap.data.mtimeMs }),
      ...failed,
    }
  }
  if (failed) return { ...target, status: 'error', ...failed }
  return { ...target, status: 'loading' }
}

export function swapFilesForSpace(next: string, previous: string): void {
  const swapped = swapSpace(useFilesSource.getState(), FILES_PER_SPACE, next, previous)
  resetFilesRootGate()
  useFilesSource.setState({ ...EMPTY, ...swapped })
  dirsQuery.reset()
  detailQuery.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useFilesSource.getState().reset()
    builtNextFiles.current?.dispose()
  })
}
