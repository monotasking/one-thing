import type { ExtensionApi } from '@onething/backend-next/extension'

type Clock = ExtensionApi['clock']

export function pause(clock: Clock, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = (): void => {
      cancel()
      signal.removeEventListener('abort', done)
      resolve()
    }
    const cancel = clock.setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

export interface Deadline {
  readonly signal: AbortSignal
  timedOut(): boolean
  clear(): void
}

export function deadline(clock: Clock, ms: number, outer: AbortSignal): Deadline {
  const controller = new AbortController()
  const expired = { value: false }
  const onOuter = (): void => { controller.abort() }
  if (outer.aborted) controller.abort()
  else outer.addEventListener('abort', onOuter, { once: true })
  const cancel = clock.setTimeout(() => {
    expired.value = true
    controller.abort()
  }, ms)
  return {
    signal: controller.signal,
    timedOut: () => expired.value,
    clear: () => {
      cancel()
      outer.removeEventListener('abort', onOuter)
    },
  }
}
