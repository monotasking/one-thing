import { useCallback, useSyncExternalStore } from 'react'


export interface WebPermissionAsk {
  tabId: string
  requestId: string
  permission: string
  origin: string
}

export interface BrowserDownloadNotice {
  tabId: string
  filename: string
  state: 'started' | 'done' | 'failed'
  path: string
}

export interface BrowserNotices {
  asks: readonly WebPermissionAsk[]
  downloads: readonly BrowserDownloadNotice[]
}

const EMPTY: BrowserNotices = { asks: [], downloads: [] }

export const MAX_DOWNLOAD_ROWS = 5

const byTab = new Map<string, BrowserNotices>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function browserNoticesOf(tabId: string): BrowserNotices {
  return byTab.get(tabId) ?? EMPTY
}

function put(tabId: string, next: BrowserNotices): void {
  byTab.set(tabId, next)
  emit()
}

export function browserPermissionRequested(ask: WebPermissionAsk): void {
  const now = browserNoticesOf(ask.tabId)
  if (now.asks.some((row) => row.requestId === ask.requestId)) return
  put(ask.tabId, { ...now, asks: [...now.asks, ask] })
}

export function browserPermissionResolved(event: { tabId: string; requestId: string }): void {
  const now = browserNoticesOf(event.tabId)
  const asks = now.asks.filter((row) => row.requestId !== event.requestId)
  if (asks.length === now.asks.length) return
  put(event.tabId, { ...now, asks })
}

export function browserDownloadFact(notice: BrowserDownloadNotice): void {
  const now = browserNoticesOf(notice.tabId)
  const rest = now.downloads.filter((row) => row.path !== notice.path)
  put(notice.tabId, { ...now, downloads: [notice, ...rest].slice(0, MAX_DOWNLOAD_ROWS) })
}

export function dismissBrowserDownload(tabId: string, path: string): void {
  const now = browserNoticesOf(tabId)
  const downloads = now.downloads.filter((row) => row.path !== path)
  if (downloads.length === now.downloads.length) return
  put(tabId, { ...now, downloads })
}

export function forgetBrowserNotices(tabId: string): void {
  if (!byTab.delete(tabId)) return
  emit()
}

export function useBrowserNotices(tabId: string): BrowserNotices {
  return useSyncExternalStore(
    useCallback((listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }, []),
    useCallback(() => browserNoticesOf(tabId), [tabId]),
  )
}

export function resetBrowserNotices(): void {
  byTab.clear()
  listeners.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetBrowserNotices)
}
