import type { Usage } from '@onething/contract/session-records'

export const COST_REQUEST_RECORD = 'ext/cost/request'

export interface CostRequest {
  readonly runId: string
  readonly requestIndex: number
  readonly purpose: string
  readonly providerId: string
  readonly modelId: string
  readonly usage: Usage
  readonly usd: number | null
}
