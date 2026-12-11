import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { ScrollAnchor } from '../data/session-view-state'


export const CHAT_TAIL_WINDOW = 24

export const CHAT_WINDOW_STEP = 48

export const CHAT_ANCHOR_BACKFILL = 12

interface Addressable {
  readonly id: string
}

export function tailWindowStart(total: number): number {
  return Math.max(0, total - CHAT_TAIL_WINDOW)
}

export function windowStartFor(start: number, index: number): number {
  if (index >= start) return start
  return Math.max(0, index - CHAT_ANCHOR_BACKFILL)
}

export function seedWindowStart(
  messages: readonly Addressable[],
  anchor: ScrollAnchor | undefined,
): number {
  const tail = tailWindowStart(messages.length)
  if (!anchor || anchor === 'bottom') return tail
  const index = messages.findIndex((message) => message.id === anchor.messageId)
  if (index < 0) return tail
  return windowStartFor(tail, index)
}


interface WindowEntry {
  start: number
  version: number
}

const WINDOWS = new Map<string, WindowEntry>()
const LISTENERS = new Map<string, Set<() => void>>()

function notify(sessionId: string): void {
  const set = LISTENERS.get(sessionId)
  if (!set) return
  for (const listener of [...set]) listener()
}

function subscribe(sessionId: string, listener: () => void): () => void {
  let set = LISTENERS.get(sessionId)
  if (!set) {
    set = new Set()
    LISTENERS.set(sessionId, set)
  }
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0) LISTENERS.delete(sessionId)
  }
}

export function peekChatWindowStart(sessionId: string): number | undefined {
  return WINDOWS.get(sessionId)?.start
}

export function seedChatWindow(sessionId: string, start: number): void {
  if (WINDOWS.has(sessionId)) return
  WINDOWS.set(sessionId, { start: Math.max(0, start), version: 0 })
}

export function growChatWindow(sessionId: string, nextStart: number): boolean {
  const entry = WINDOWS.get(sessionId)
  const next = Math.max(0, nextStart)
  if (!entry) {
    WINDOWS.set(sessionId, { start: next, version: 1 })
    notify(sessionId)
    return true
  }
  if (next >= entry.start) return false
  entry.start = next
  entry.version += 1
  notify(sessionId)
  return true
}

export type WindowReach =
  | 'ready'
  | 'grew'
  | 'absent'

export function reachChatWindow(
  sessionId: string,
  messages: readonly Addressable[],
  messageId: string,
): WindowReach {
  const index = messages.findIndex((message) => message.id === messageId)
  if (index < 0) return 'absent'
  const start = WINDOWS.get(sessionId)?.start ?? tailWindowStart(messages.length)
  if (index >= start) return 'ready'
  return growChatWindow(sessionId, windowStartFor(start, index)) ? 'grew' : 'ready'
}

export function releaseChatWindow(sessionId: string): void {
  WINDOWS.delete(sessionId)
}

export function resetChatWindows(): void {
  WINDOWS.clear()
  LISTENERS.clear()
}

export function chatWindowKeys(): readonly string[] {
  return [...WINDOWS.keys()]
}


export function useChatWindowStart(
  sessionId: string,
  messages: readonly Addressable[],
  anchor: ScrollAnchor | undefined,
): number {
  const stored = useSyncExternalStore(
    (listener) => subscribe(sessionId, listener),
    () => WINDOWS.get(sessionId)?.start,
    () => WINDOWS.get(sessionId)?.start,
  )
  const seeded = stored ?? seedWindowStart(messages, anchor)
  const lastRef = useRef<{ sid: string; start: number } | undefined>(undefined)
  const last = lastRef.current
  const start = last && last.sid === sessionId ? Math.min(last.start, seeded) : seeded
  lastRef.current = { sid: sessionId, start }
  const startRef = useRef(start)
  startRef.current = start

  useLayoutEffect(() => {
    seedChatWindow(sessionId, startRef.current)
    return () => releaseChatWindow(sessionId)
  }, [sessionId])

  return start
}

export function useChatWindowVersion(sessionId: string): number {
  return useSyncExternalStore(
    (listener) => subscribe(sessionId, listener),
    () => WINDOWS.get(sessionId)?.version ?? 0,
    () => WINDOWS.get(sessionId)?.version ?? 0,
  )
}

if (import.meta.hot) import.meta.hot.dispose(() => resetChatWindows())
