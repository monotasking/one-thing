
const settled = new Set<string>()

export function markBrowserTabSettled(tabId: string): void {
  settled.add(tabId)
}

export function hasBrowserTabSettled(tabId: string): boolean {
  return settled.has(tabId)
}

export function forgetBrowserTabSettled(tabId: string): void {
  settled.delete(tabId)
}

export function resetBrowserSettled(): void {
  settled.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetBrowserSettled)
}
