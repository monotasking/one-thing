import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { nativeViewBridge } from './browser-port'
import type { NativeViewPush } from './browser-port'


export interface BrowserFindState {
  open: boolean
  query: string
  active: number
  total: number
}

export const CLOSED_FIND: BrowserFindState = { open: false, query: '', active: 0, total: 0 }

const states = new Map<string, BrowserFindState>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function browserFindOf(tabId: string): BrowserFindState {
  return states.get(tabId) ?? CLOSED_FIND
}

function patch(tabId: string, next: Partial<BrowserFindState>): void {
  const now = browserFindOf(tabId)
  const merged = { ...now, ...next }
  if (
    merged.open === now.open
    && merged.query === now.query
    && merged.active === now.active
    && merged.total === now.total
  ) return
  states.set(tabId, merged)
  emit()
}



function send(tabId: string, text: string, forward: boolean): void {
  nativeViewBridge()?.send({ verb: 'find', viewId: tabId, text, forward })
}

export function openBrowserFind(tabId: string): void {
  patch(tabId, { open: true })
}

export function closeBrowserFind(tabId: string): void {
  nativeViewBridge()?.send({ verb: 'findStop', viewId: tabId })
  patch(tabId, { open: false, active: 0, total: 0 })
}

export function setBrowserFindQuery(tabId: string, query: string): void {
  patch(tabId, { query })
  if (!query) {
    nativeViewBridge()?.send({ verb: 'findStop', viewId: tabId })
    patch(tabId, { active: 0, total: 0 })
    return
  }
  send(tabId, query, true)
}

export function browserFindNext(tabId: string): void {
  const { query } = browserFindOf(tabId)
  if (query) send(tabId, query, true)
}

export function browserFindPrevious(tabId: string): void {
  const { query } = browserFindOf(tabId)
  if (query) send(tabId, query, false)
}

export function forgetBrowserFind(tabId: string): void {
  if (!states.delete(tabId)) return
  emit()
}


let openCount = 0
let unsubscribe: (() => void) | undefined

export function onBrowserFindPush(message: NativeViewPush): void {
  if (message.kind !== 'find') return
  if (!browserFindOf(message.viewId).open) return
  patch(message.viewId, { active: message.active, total: message.total })
}

export function useBrowserFind(tabId: string): BrowserFindState {
  useEffect(() => {
    openCount += 1
    if (openCount === 1) {
      const bridge = nativeViewBridge()
      unsubscribe = bridge?.on(onBrowserFindPush)
    }
    return () => {
      openCount -= 1
      if (openCount > 0) return
      unsubscribe?.()
      unsubscribe = undefined
    }
  }, [])
  return useSyncExternalStore(
    useCallback((listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }, []),
    useCallback(() => browserFindOf(tabId), [tabId]),
  )
}

export function resetBrowserFind(): void {
  openCount = 0
  unsubscribe?.()
  unsubscribe = undefined
  states.clear()
  listeners.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetBrowserFind)
}
