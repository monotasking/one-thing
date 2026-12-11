import { chooseBackend } from './backends'
import type { UsageBackend } from './usage-backend'
import { NextUsageBackend } from './next/usage-next'

const builtNext: { current?: NextUsageBackend } = {}

const nextUsage = (): UsageBackend => {
  builtNext.current = new NextUsageBackend()
  return builtNext.current
}

export function usageBackend(): UsageBackend | undefined {
  return chooseBackend({ next: nextUsage })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
