import type { PresentedResource } from '@shared/events/session-commands'
import { useEffect, useSyncExternalStore } from 'react'
import { useStore } from 'zustand'
import type { PermissionResponse } from '@shared/ipc/permissions'
import type { ResolvedSegment } from '../references/segment'
import type { PageResultReference } from './page-results'
import type { ChatBackend, ChatRegistryHooks, ChatRoster, ChatSource, ChatSourceState } from './chat-backend'
import { chooseBackend } from './backends'
import { legacyChatBackend } from './chat-backend-legacy'
import { NextChatBackend } from './next/chat-backend-next'
import { onSessionsDeleted } from './sessions-source'


export type { ChatSource, ChatSourceState, ChatSourceStatus } from './chat-backend'
export { selectCurrentRunning, selectEngineBusy } from './chat-backend'

export type RunEndedListener = (sessionId: string) => void

const runEndedListeners = new Set<RunEndedListener>()

export function onRunEnded(listener: RunEndedListener): () => void {
  runEndedListeners.add(listener)
  return () => runEndedListeners.delete(listener)
}

function announceRunEnded(sessionId: string): void {
  for (const listener of [...runEndedListeners]) listener(sessionId)
}


interface RegistryEntry {
  source: ChatSource
  refs: number
}

const entries = new Map<string, RegistryEntry>()
const sweeping = new Set<string>()


export const CHAT_SOURCE_DOCK_LIMIT = 8

const docked = new Map<string, ChatSource>()

function dock(id: string, source: ChatSource): void {
  ensureRosterHook()
  docked.delete(id)
  docked.set(id, source)
  while (docked.size > CHAT_SOURCE_DOCK_LIMIT) {
    const oldest = docked.keys().next()
    if (oldest.done) break
    evict(oldest.value)
  }
}

function evict(id: string): void {
  const parked = docked.get(id)
  if (!parked) return
  docked.delete(id)
  parked.dispose()
}

function undock(id: string): ChatSource | undefined {
  const parked = docked.get(id)
  if (!parked) return undefined
  docked.delete(id)
  return parked
}

function forget(sessionIds: readonly string[]): void {
  for (const id of sessionIds) evict(id)
}

let stopRoster: (() => void) | undefined
function ensureRosterHook(): void {
  if (stopRoster) return
  stopRoster = onSessionsDeleted(forget)
}
let currentId = ''
let currentRef: ChatSource | undefined
const currentListeners = new Set<() => void>()

function notifyCurrent(): void {
  for (const listener of [...currentListeners]) listener()
}

function ensure(id: string): ChatSource {
  const hit = entries.get(id)
  if (hit) return hit.source
  const parked = undock(id)
  const source = parked ?? chatBackend().createMachine(id, registryHooks)
  entries.set(id, { source, refs: 0 })
  return source
}

function retain(id: string): ChatSource {
  const source = ensure(id)
  entries.get(id)!.refs += 1
  return source
}

function acquire(id: string): ChatSource {
  const source = retain(id)
  void source.open()
  return source
}

function release(id: string): void {
  const entry = entries.get(id)
  if (!entry) return
  entry.refs = Math.max(0, entry.refs - 1)
  if (entry.refs > 0) return
  if (sweeping.has(id)) return
  sweeping.add(id)
  queueMicrotask(() => {
    sweeping.delete(id)
    const still = entries.get(id)
    if (!still || still.refs > 0) return
    entries.delete(id)
    dock(id, still.source)
  })
}

const legacyChat = (): ChatBackend => legacyChatBackend
const nextChat = (): ChatBackend => new NextChatBackend()
function chatBackend(): ChatBackend {
  return chooseBackend({ legacy: legacyChat, next: nextChat })
}

const roster: ChatRoster = {
  find,
  *live() {
    for (const { source } of entries.values()) yield source
    yield* docked.values()
  },
  *present() {
    for (const { source } of entries.values()) yield source
  },
}

const registryHooks: ChatRegistryHooks = {
  ensureSubscribed,
  openCurrent: (id) => chatSources.openCurrent(id),
  resetAll: () => chatSources.resetAll(),
  announceRunEnded,
}

function ensureSubscribed(): Promise<void> {
  return chatBackend().attach(roster)
}

function find(id: string): ChatSource | undefined {
  return entries.get(id)?.source ?? docked.get(id)
}

function unsubscribeAll(): void {
  chatBackend().detach()
}

export const chatSources = {
  acquire,
  retain,
  release,
  get: (id: string): ChatSource | undefined => find(id),
  ensure,
  ensureSubscribed,
  currentSessionId: (): string => currentId,
  currentSource: (): ChatSource => {
    if (!currentRef) currentRef = acquire(currentId)
    return currentRef
  },
  subscribeCurrent: (listener: () => void): (() => void) => {
    currentListeners.add(listener)
    return () => void currentListeners.delete(listener)
  },
  setCurrent: (id: string): ChatSource => {
    if (currentRef && currentId === id) return currentRef
    const next = acquire(id)
    const prev = currentRef
    currentId = id
    currentRef = next
    notifyCurrent()
    if (prev) release(prev.sessionId)
    return next
  },
  openCurrent: (id: string): Promise<void> => chatSources.setCurrent(id).open(),
  forget,
  resetAll: (): void => {
    unsubscribeAll()
    for (const entry of [...entries.values()]) entry.source.dispose()
    entries.clear()
    for (const parked of [...docked.values()]) parked.dispose()
    docked.clear()
    stopRoster?.()
    stopRoster = undefined
    sweeping.clear()
    currentRef = undefined
    currentId = ''
    notifyCurrent()
  },
  ownedIds: (): string[] => [...entries.keys()],
  dockedIds: (): string[] => [...docked.keys()],
}


export function useChatSourceOf<T>(sessionId: string, selector: (state: ChatSourceState) => T): T {
  const source = chatSources.ensure(sessionId)
  useEffect(() => {
    chatSources.retain(sessionId)
    return () => chatSources.release(sessionId)
  }, [sessionId])
  return useStore(source.store, selector)
}

function useCurrentChatSource<T>(selector: (state: ChatSourceState) => T): T {
  const source = useSyncExternalStore(
    chatSources.subscribeCurrent,
    chatSources.currentSource,
    chatSources.currentSource,
  )
  return useStore(source.store, selector)
}

export const useChatSource = Object.assign(useCurrentChatSource, {
  getState: (): ChatSourceState => chatSources.currentSource().getState(),
  setState: (partial: Partial<ChatSourceState>): void =>
    chatSources.currentSource().setState(partial),
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    chatSources.resetAll()
    runEndedListeners.clear()
  })
}

export function sendChatMessage(
  text: string,
  attachments = 0,
  sessionId?: string,
  segments?: readonly ResolvedSegment[],
  files?: readonly File[],
  presented?: readonly PresentedResource[],
): boolean {
  return sourceFor(sessionId)?.getState().send(text, attachments, segments, files, presented) ?? false
}

export function pushChatNotice(kind: 'ask-rejected', sessionId?: string): void {
  sourceFor(sessionId)?.getState().notice(kind)
}

export function abortChatRun(sessionId?: string): void {
  sourceFor(sessionId)?.getState().abort()
}

export function respondChatPermission(
  toolCallId: string,
  decision: PermissionResponse,
  sessionId?: string,
): void {
  sourceFor(sessionId)?.getState().respondPermission(toolCallId, decision)
}

export function loadOlderChatMessages(sessionId?: string): boolean {
  return sourceFor(sessionId)?.getState().loadOlder() ?? false
}

export function fetchChatToolResult(ref: PageResultReference, sessionId?: string): void {
  sourceFor(sessionId)?.getState().fetchToolResult(ref)
}

function sourceFor(sessionId: string | undefined): ChatSource | undefined {
  return sessionId === undefined ? chatSources.currentSource() : chatSources.get(sessionId)
}
