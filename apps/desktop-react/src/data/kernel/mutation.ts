import type { AsyncSource } from './async-source'
import { messageOf } from './async-source'


export interface MutationSnapshot {
  readonly pending: boolean
  readonly pendingKeys: ReadonlySet<string>
  readonly error: string | undefined
}

export type Rollback = () => void

export interface MutationOptions<I, R> {
  run: (input: I) => Promise<R>
  key?: (input: I) => string
  optimistic?: (input: I) => Rollback | void
  onError?: (error: Error, input: I) => void
  settle?: (result: R, input: I) => void
}

export interface Mutation<I, R> extends AsyncSource {
  readonly name: string
  get(): MutationSnapshot
  run(input: I): Promise<R | undefined>
  reset(): void
}

const EMPTY_KEYS: ReadonlySet<string> = new Set()

export function createMutation<I, R>(name: string, opts: MutationOptions<I, R>): Mutation<I, R> {
  const counts = new Map<string, number>()
  let inflight = 0
  let error: string | undefined
  const listeners = new Set<() => void>()

  let cached: MutationSnapshot = { pending: false, pendingKeys: EMPTY_KEYS, error: undefined }
  let keysRev = 0
  let cachedKeysRev = -1

  function get(): MutationSnapshot {
    const pending = inflight > 0
    if (cached.pending === pending && cachedKeysRev === keysRev && cached.error === error) {
      return cached
    }
    cachedKeysRev = keysRev
    cached = {
      pending,
      pendingKeys: counts.size === 0 ? EMPTY_KEYS : new Set(counts.keys()),
      error,
    }
    return cached
  }

  function emit(): void {
    get()
    for (const listener of listeners) listener()
  }

  function mark(key: string | undefined, delta: 1 | -1): void {
    inflight += delta
    if (key === undefined) return
    const next = (counts.get(key) ?? 0) + delta
    if (next > 0) counts.set(key, next)
    else counts.delete(key)
    keysRev += 1
  }

  return {
    name,
    get,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    isPending: (key) => (key === undefined ? inflight > 0 : counts.has(key)),
    async run(input) {
      const key = opts.key?.(input)
      const rollback = opts.optimistic?.(input) ?? undefined
      error = undefined
      mark(key, 1)
      emit()
      try {
        const result = await opts.run(input)
        mark(key, -1)
        emit()
        opts.settle?.(result, input)
        return result
      } catch (raw) {
        const failure = raw instanceof Error ? raw : new Error(messageOf(raw))
        rollback?.()
        error = failure.message
        mark(key, -1)
        emit()
        opts.onError?.(failure, input)
        return undefined
      }
    },
    reset() {
      counts.clear()
      inflight = 0
      error = undefined
      keysRev += 1
      emit()
    },
  }
}
