import { chooseBackend } from './backends'
import type { TimersBackend } from './timers-backend'
import { NextTimersBackend } from './next/timers-next'

/** 定时器用哪套实现(接缝 `timers-backend.ts`)。只有新后端有 —— 只交 `next`。判据只在 `backends.ts`。 */
const builtNext: { current?: NextTimersBackend } = {}

const nextTimers = (): TimersBackend => {
  builtNext.current = new NextTimersBackend()
  return builtNext.current
}

export function timersBackend(): TimersBackend | undefined {
  return chooseBackend({ next: nextTimers })
}

/** **HMR 退役**:复用新后端那一份的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
