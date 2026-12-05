export interface Clock {
  now(): number
  monotonic(): number
  setTimeout(callback: () => void, ms: number): () => void
}

export const systemClock: Clock = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
  setTimeout: (callback, ms) => {
    const handle = setTimeout(callback, ms)
    return () => clearTimeout(handle)
  },
}

export interface ManualClock extends Clock {
  advance(ms: number): void
  pendingTimers(): number
}

export function createManualClock(start = 0): ManualClock {
  let current = start
  let nextId = 1
  const timers = new Map<number, { at: number; callback: () => void }>()
  return {
    now: () => current,
    monotonic: () => current,
    setTimeout: (callback, ms) => {
      const id = nextId++
      timers.set(id, { at: current + ms, callback })
      return () => { timers.delete(id) }
    },
    advance: (ms) => {
      const target = current + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        current = due[1].at
        due[1].callback()
      }
      current = target
    },
    pendingTimers: () => timers.size,
  }
}
