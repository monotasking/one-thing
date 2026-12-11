
const REQUESTS = new Set<string>()

export function requestBrowserFocus(tabId: string): void {
  REQUESTS.add(tabId)
}

export function takeBrowserFocusRequest(tabId: string): boolean {
  return REQUESTS.delete(tabId)
}

export function resetBrowserFocusRequests(): void {
  REQUESTS.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetBrowserFocusRequests)
}
