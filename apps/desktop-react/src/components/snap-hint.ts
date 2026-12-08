import { useSyncExternalStore } from 'react'
import type { ShelfSide } from '../stage/types'

let current: ShelfSide | null = null
const subscribers = new Set<() => void>()

export function setSnapSide(next: ShelfSide | null): void {
  if (next === current) return
  current = next
  for (const notify of subscribers) notify()
}

function subscribe(notify: () => void): () => void {
  subscribers.add(notify)
  return () => {
    subscribers.delete(notify)
  }
}

export function useSnapSide(): ShelfSide | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  )
}
