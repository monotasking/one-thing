
export const FIRST_SCREEN_YIELD_MS = 1500

const pending = new Set<string>()

const landed = new Set<string>()

const waiting = new Map<string, Set<() => void>>()

export function markFirstScreenPending(sessionId: string): void {
  if (!sessionId) return
  landed.delete(sessionId)
  pending.add(sessionId)
}

export function markFirstScreenLanded(sessionId: string): void {
  if (!sessionId) return
  pending.delete(sessionId)
  landed.add(sessionId)
  const waiters = waiting.get(sessionId)
  if (!waiters) return
  waiting.delete(sessionId)
  for (const wake of waiters) wake()
}

export function whenFirstScreen(sessionId: string, timeoutMs = FIRST_SCREEN_YIELD_MS): Promise<void> {
  if (!sessionId || landed.has(sessionId)) return Promise.resolve()
  return Promise.resolve().then(() => {
    if (landed.has(sessionId) || !pending.has(sessionId)) return undefined
    return new Promise<void>((resolve) => {
      let done = false
      const wake = (): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        waiting.get(sessionId)?.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, timeoutMs)
      const waiters = waiting.get(sessionId) ?? new Set<() => void>()
      waiters.add(wake)
      waiting.set(sessionId, waiters)
    })
  })
}

export function resetFirstScreen(): void {
  pending.clear()
  landed.clear()
  for (const waiters of [...waiting.values()]) for (const wake of waiters) wake()
  waiting.clear()
}
