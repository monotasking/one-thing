import { chooseBackend } from './backends'
import type { TimersBackend } from './timers-backend'
import { NextTimersBackend } from './next/timers-next'

const builtNext: { current?: NextTimersBackend } = {}

const nextTimers = (): TimersBackend => {
  builtNext.current = new NextTimersBackend()
  return builtNext.current
}

export function timersBackend(): TimersBackend | undefined {
  return chooseBackend({ next: nextTimers })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
