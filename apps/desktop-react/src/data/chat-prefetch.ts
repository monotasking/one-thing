import { SESSION_PREFETCH_HOVER_MS } from '../components/motion'
import { chatSources } from './chat-source'



export const SESSION_PREFETCH_WINDOW_MS = 1000

export const SESSION_PREFETCH_RATE = 3


let spent: number[] = []

function affordable(now: number): boolean {
  while (spent.length > 0 && now - spent[0] >= SESSION_PREFETCH_WINDOW_MS) spent.shift()
  return spent.length < SESSION_PREFETCH_RATE
}


export function prefetchSession(sessionId: string, now = Date.now()): boolean {
  if (!sessionId) return false
  if (chatSources.get(sessionId)) return false
  if (!affordable(now)) return false
  spent.push(now)
  chatSources.acquire(sessionId)
  chatSources.release(sessionId)
  return true
}


let hoverId = ''
let hoverTimer: ReturnType<typeof setTimeout> | undefined

export function hoverSessionRow(sessionId: string): void {
  if (!sessionId || sessionId === hoverId) return
  leaveSessionRow()
  hoverId = sessionId
  hoverTimer = setTimeout(() => {
    hoverTimer = undefined
    hoverId = ''
    prefetchSession(sessionId)
  }, SESSION_PREFETCH_HOVER_MS)
}

export function leaveSessionRow(): void {
  if (hoverTimer) clearTimeout(hoverTimer)
  hoverTimer = undefined
  hoverId = ''
}


export function resetChatPrefetch(): void {
  leaveSessionRow()
  spent = []
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetChatPrefetch()
  })
}
