import type { AsyncSource } from './async-source'
import { messageOf } from './async-source'


export type QueryPhase = 'initial' | 'ready'

export interface QuerySnapshot<T> {
  readonly data: T | undefined
  readonly phase: QueryPhase
  readonly inflight: boolean
  readonly error: string | undefined
  readonly updatedAt: number
  readonly dataRev: number
}

export interface FetchContext<T = unknown> {
  readonly key: string
  readonly force: boolean
  readonly previous?: T
  readonly signal?: AbortSignal
}

export type QueryFetcher<T> = (ctx: FetchContext<T>) => Promise<T>

export interface QueryOptions<T> {
  equals?: (a: T, b: T) => boolean
}

export interface Query<T> extends AsyncSource {
  readonly key: string
  get(): QuerySnapshot<T>
  ensure(): Promise<void>
  refetch(): Promise<void>
  patch(next: T | ((prev: T | undefined) => T | undefined)): () => void
  invalidate(): void
  reset(): void
}

export interface QueryFamily<T, K extends string = string> {
  readonly name: string
  get(key: K): Query<T>
  invalidate(key?: K): void
  drop(key: K): void
  reset(): void
  keys(): readonly string[]
  subscribe(listener: () => void): () => void
}

interface Entry<T> {
  data: T | undefined
  phase: QueryPhase
  error: string | undefined
  updatedAt: number
  dataRev: number
  dirty: boolean
}

function freshEntry<T>(): Entry<T> {
  return { data: undefined, phase: 'initial', error: undefined, updatedAt: 0, dataRev: 0, dirty: false }
}

const SUPERSEDED = 'superseded by a newer fetch on the same key'

function createEntryQuery<T>(
  fullKey: string,
  key: string,
  fetcher: QueryFetcher<T>,
  equals: (a: T, b: T) => boolean,
  notifyFamily: () => void = () => undefined,
): Query<T> {
  let state = freshEntry<T>()
  let running: { promise: Promise<void>; force: boolean; abort: AbortController } | undefined
  let inflight = false
  let staleWhileRunning = false
  const listeners = new Set<() => void>()

  let cached: QuerySnapshot<T> = {
    data: undefined,
    phase: 'initial',
    inflight: false,
    error: undefined,
    updatedAt: 0,
    dataRev: 0,
  }

  function get(): QuerySnapshot<T> {
    if (
      cached.data === state.data &&
      cached.phase === state.phase &&
      cached.inflight === inflight &&
      cached.error === state.error &&
      cached.updatedAt === state.updatedAt &&
      cached.dataRev === state.dataRev
    ) {
      return cached
    }
    cached = {
      data: state.data,
      phase: state.phase,
      inflight,
      error: state.error,
      updatedAt: state.updatedAt,
      dataRev: state.dataRev,
    }
    return cached
  }

  function emit(): void {
    get()
    for (const listener of listeners) listener()
    notifyFamily()
  }

  function settle(value: T): void {
    const changed = state.data === undefined || !equals(state.data, value)
    state = {
      data: changed ? value : state.data,
      phase: 'ready',
      error: undefined,
      updatedAt: Date.now(),
      dataRev: changed ? state.dataRev + 1 : state.dataRev,
      dirty: false,
    }
  }

  function start(force: boolean): Promise<void> {
    if (running) {
      if (running.force || !force) return running.promise
      running.abort.abort(SUPERSEDED)
      return running.promise.then(() => start(true))
    }

    const abort = new AbortController()
    const promise = (async () => {
      inflight = true
      emit()
      try {
        const value = await fetcher({ key, force, previous: state.data, signal: abort.signal })
        settle(value)
      } catch (error) {
        if (!abort.signal.aborted) {
          state = { ...state, error: messageOf(error), dirty: false }
        }
      } finally {
        running = undefined
        inflight = false
        if (staleWhileRunning) {
          staleWhileRunning = false
          state = { ...state, dirty: true }
        }
        emit()
        if (state.dirty && listeners.size > 0 && !abort.signal.aborted) void start(true)
      }
    })()

    running = { promise, force, abort }
    return promise
  }

  return {
    key: fullKey,
    get,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    isPending: () => inflight,
    ensure: () => {
      if (state.dataRev > 0 && !state.dirty) return running?.promise ?? Promise.resolve()
      return start(false)
    },
    refetch: () => start(true),
    patch(next) {
      const before = state
      const value =
        typeof next === 'function'
          ? (next as (prev: T | undefined) => T | undefined)(state.data)
          : next
      if (value === undefined) return () => undefined
      state = {
        ...state,
        data: value,
        phase: 'ready',
        dataRev: state.dataRev + 1,
      }
      emit()
      let rolled = false
      return () => {
        if (rolled) return
        rolled = true
        state = before
        emit()
      }
    },
    invalidate() {
      state = { ...state, dirty: true }
      if (running) { staleWhileRunning = true; return }
      if (listeners.size > 0) void start(true)
      else emit()
    },
    reset() {
      running?.abort.abort(SUPERSEDED)
      state = freshEntry<T>()
      running = undefined
      inflight = false
      emit()
    },
  }
}

export function createQueryFamily<T, K extends string = string>(
  name: string,
  fetcher: QueryFetcher<T>,
  opts: QueryOptions<T> = {},
): QueryFamily<T, K> {
  const equals = opts.equals ?? Object.is
  const entries = new Map<string, Query<T>>()
  const familyListeners = new Set<() => void>()

  function notifyFamily(): void {
    for (const listener of familyListeners) listener()
  }

  function get(key: K): Query<T> {
    const existing = entries.get(key)
    if (existing) return existing
    const created = createEntryQuery<T>(`${name}:${key}`, key, fetcher, equals, notifyFamily)
    entries.set(key, created)
    return created
  }

  return {
    name,
    get,
    invalidate(key) {
      if (key !== undefined) {
        entries.get(key)?.invalidate()
        return
      }
      for (const entry of entries.values()) entry.invalidate()
    },
    drop(key) {
      const entry = entries.get(key)
      if (!entry) return
      entries.delete(key)
      entry.reset()
    },
    reset() {
      for (const entry of entries.values()) entry.reset()
      entries.clear()
    },
    keys: () => Array.from(entries.keys()),
    subscribe(listener) {
      familyListeners.add(listener)
      return () => {
        familyListeners.delete(listener)
      }
    },
  }
}

export function createQuery<T>(
  name: string,
  fetcher: QueryFetcher<T>,
  opts: QueryOptions<T> = {},
): Query<T> {
  return createQueryFamily<T>(name, fetcher, opts).get('')
}
