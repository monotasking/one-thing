import { AT_BOTTOM_EPS } from '../content/follow'
import { onSessionsRemoved } from './sessions-source'


export type ScrollAnchor = 'bottom' | { readonly messageId: string; readonly offset: number }

export interface SessionViewState {
  readonly scrollAnchor?: ScrollAnchor
}

const VIEW = new Map<string, SessionViewState>()

const EMPTY_VIEW: SessionViewState = {}

export function readSessionViewState(sessionId: string): SessionViewState {
  return VIEW.get(sessionId) ?? EMPTY_VIEW
}

export function readSessionScrollAnchor(sessionId: string): ScrollAnchor | undefined {
  return VIEW.get(sessionId)?.scrollAnchor
}

export function saveSessionScrollAnchor(sessionId: string, anchor: ScrollAnchor | undefined): void {
  if (!anchor) return
  ensureRosterHook()
  VIEW.set(sessionId, { ...VIEW.get(sessionId), scrollAnchor: anchor })
}

export function dropSessionViewState(sessionId: string): void {
  VIEW.delete(sessionId)
}

export function forgetSessionViewStates(sessionIds: readonly string[]): void {
  for (const id of sessionIds) dropSessionViewState(id)
}

let stopRoster: (() => void) | undefined
function ensureRosterHook(): void {
  if (stopRoster) return
  stopRoster = onSessionsRemoved(forgetSessionViewStates)
}

export function resetSessionViewStates(): void {
  VIEW.clear()
  stopRoster?.()
  stopRoster = undefined
}


export function sessionViewStateKeys(): readonly string[] {
  return [...VIEW.keys()]
}


function anchorNodeOf(container: HTMLElement, messageId: string): HTMLElement | undefined {
  for (const node of container.querySelectorAll<HTMLElement>('[data-message-id]')) {
    if (node.getAttribute('data-message-id') === messageId) return node
  }
  return undefined
}

export function measureScrollAnchor(container: HTMLElement): ScrollAnchor | undefined {
  if (!container.isConnected) return undefined
  const gap = container.scrollHeight - container.clientHeight - container.scrollTop
  if (gap <= AT_BOTTOM_EPS) return 'bottom'
  const base = container.getBoundingClientRect().top
  for (const node of container.querySelectorAll<HTMLElement>('[data-message-id]')) {
    const id = node.getAttribute('data-message-id')
    if (!id) continue
    const rect = node.getBoundingClientRect()
    if (rect.bottom <= base) continue
    return { messageId: id, offset: rect.top - base }
  }
  return undefined
}

export function applyScrollAnchor(
  container: HTMLElement,
  anchor: ScrollAnchor,
  write: (top: number) => void = (top) => void (container.scrollTop = top),
): boolean {
  if (anchor === 'bottom') {
    write(container.scrollHeight)
    return true
  }
  const node = anchorNodeOf(container, anchor.messageId)
  if (!node) return false
  const origin = container.getBoundingClientRect().top - container.scrollTop
  const top = node.getBoundingClientRect().top - origin
  write(top - anchor.offset)
  return true
}

if (import.meta.hot) import.meta.hot.dispose(() => resetSessionViewStates())

