import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import type { AsyncSource } from './async-source'
import { IDLE_ASYNC_SOURCE } from './async-source'
import type { Mutation, MutationSnapshot } from './mutation'
import type { Query, QuerySnapshot } from './query'


export function useQuery<T>(query: Query<T>): QuerySnapshot<T> {
  const subscribe = useCallback((listener: () => void) => query.subscribe(listener), [query])
  const snapshot = useCallback(() => query.get(), [query])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export interface HeldSnapshot<T> extends QuerySnapshot<T> {
  readonly stale: boolean
  readonly shownKey: string
}

interface Shown<T> {
  readonly key: string
  readonly data: T
}

export function useQueryHeld<T>(query: Query<T>): HeldSnapshot<T> {
  const snapshot = useQuery(query)
  const key = query.key
  const [shown, setShown] = useState<Shown<T> | null>(null)

  const own = snapshot.data !== undefined
  if (own && (shown === null || shown.key !== key || !Object.is(shown.data, snapshot.data))) {
    setShown({ key, data: snapshot.data as T })
  }

  const holding = !own && shown !== null && shown.key !== key
  const data = holding ? shown.data : snapshot.data
  const shownKey = holding ? shown.key : key

  return useMemo(
    () => ({ ...snapshot, data, stale: holding, shownKey }),
    [snapshot, data, holding, shownKey],
  )
}

export function useMutation<I, R>(mutation: Mutation<I, R>): MutationSnapshot {
  const subscribe = useCallback((listener: () => void) => mutation.subscribe(listener), [mutation])
  const snapshot = useCallback(() => mutation.get(), [mutation])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function useAsyncPending(source: AsyncSource | undefined, key?: string): boolean {
  const bound = source ?? IDLE_ASYNC_SOURCE
  const subscribe = useCallback((listener: () => void) => bound.subscribe(listener), [bound])
  const snapshot = useCallback(() => bound.isPending(key), [bound, key])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
