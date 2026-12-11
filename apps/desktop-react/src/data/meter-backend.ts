import type { ProviderQuota } from '@shared/contracts/quota'

export interface MeterBackend {
  watch: (sessionId: string, isWatching: (sessionId: string) => boolean) => Promise<void>
  unwatchAll: () => void
  refetch: (sessionId: string) => Promise<void>
  reset: () => void
  readonly reads: MeterReads
}

export interface MeterReads {
  useView: (sessionId: string, windowTokens: number | null) => MeterView
  useQuotaFacts: (sessionId: string) => { key: string; facts: QuotaFacts | null }
}

export interface MeterView {
  present: boolean
  contextUsed: number | null
  contextMax: number | null
  tokensIn: number | null
  tokensOut: number | null
  costUsd: number | null
  providerCostUsd: number | null
  cacheHitPct: number | null
}

export const EMPTY_VIEW: MeterView = {
  present: false,
  contextUsed: null,
  contextMax: null,
  tokensIn: null,
  tokensOut: null,
  costUsd: null,
  providerCostUsd: null,
  cacheHitPct: null,
}

export interface QuotaFacts {
  providerId: string
  quota: ProviderQuota
  credentialId?: string
  localMonthUsd: number | null
}
