import { chooseBackend } from './backends'
import type { UsageBackend } from './usage-backend'
import { NextUsageBackend } from './next/usage-next'

/**
 * 设置页「用量」用哪套实现(接缝 `usage-backend.ts`)。只有新后端有跨会话的用量读数 —— 只交 `next`,旧后端下答 undefined
 * (页表那一行自述 `nextOnly`,旧后端下导航里不列这一页)。判据只在 `backends.ts`。
 */
const builtNext: { current?: NextUsageBackend } = {}

const nextUsage = (): UsageBackend => {
  builtNext.current = new NextUsageBackend()
  return builtNext.current
}

export function usageBackend(): UsageBackend | undefined {
  return chooseBackend({ next: nextUsage })
}

/** **HMR 退役**:新后端那一份订的推送住在这个模块实例上;复用它自己的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
