import { create } from 'zustand'
import { chooseBackend } from './backends'
import type { MeterBackend, MeterView, QuotaFacts } from './meter-backend'
import { legacyMeterBackend } from './meter-backend-legacy'
import { NextMeterBackend } from './next/meter-next'
import { useCurrentModelSelection, useModelWindow } from './models-source'


export type { MeterView, QuotaFacts } from './meter-backend'
export { EMPTY_VIEW } from './meter-backend'
export type { MeterFacts } from './meter-backend-legacy'
export {
  applyQuotaPush,
  cacheHitPctOf,
  contextUsedOf,
  isMeterInvalidation,
  meterQuery,
  meterViewOf,
  monthlyProviderCostOf,
  quotaQuery,
  quotaQueryKey,
} from './meter-backend-legacy'

const legacyMeter = (): MeterBackend => legacyMeterBackend
const nextMeter = (): MeterBackend => new NextMeterBackend()
function meterBackend(): MeterBackend {
  return chooseBackend({ legacy: legacyMeter, next: nextMeter })
}


export interface MeterSourceState {
  watching: Readonly<Record<string, number>>

  open: (sessionId: string | null) => Promise<void>
  close: (sessionId: string | null) => void
  refresh: (sessionId: string) => Promise<void>
  reset: () => void
}

export const useMeterSource = create<MeterSourceState>()((set, get) => {
  const isWatching = (sessionId: string): boolean => (get().watching[sessionId] ?? 0) > 0

  return {
    watching: {},

    open: async (sessionId) => {
      const next = sessionId ?? ''
      set((s) => ({ watching: { ...s.watching, [next]: (s.watching[next] ?? 0) + 1 } }))
      if (!next) return
      await meterBackend().watch(next, isWatching)
    },

    close: (sessionId) => {
      const at = sessionId ?? ''
      set((s) => {
        const left = (s.watching[at] ?? 0) - 1
        const watching = { ...s.watching }
        if (left > 0) watching[at] = left
        else delete watching[at]
        return { watching }
      })
      if (Object.keys(get().watching).some((id) => id !== '')) return
      meterBackend().unwatchAll()
    },

    refresh: async (sessionId) => {
      if (!sessionId) return
      await meterBackend().refetch(sessionId)
    },

    reset: () => {
      meterBackend().reset()
      set({ watching: {} })
    },
  }
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useMeterSource.getState().reset()
  })
}


export function useMeterView(sessionId: string): MeterView {
  const selection = useCurrentModelSelection(sessionId)
  const windowTokens = useModelWindow(selection)
  return meterBackend().reads.useView(sessionId, windowTokens)
}

export function useQuotaFacts(sessionId: string): { key: string; facts: QuotaFacts | null } {
  return meterBackend().reads.useQuotaFacts(sessionId)
}
