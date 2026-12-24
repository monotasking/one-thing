import type { TokenPrice } from '@onething/contract/models'
import type { Usage } from '@onething/contract/session-records'

export const COST_REQUEST_RECORD = 'ext/cost/request'

export const COST_REPRICED_RECORD = 'ext/cost/repriced'

export type TokenRates = Required<TokenPrice>

export interface CostRequest {
  readonly runId: string
  readonly requestIndex: number
  readonly purpose: string
  readonly providerId: string
  readonly modelId: string
  readonly usage: Usage
  readonly usd: number | null
  readonly rates?: TokenRates
}

export interface CostRepricedLine {
  readonly time: number
  readonly providerId: string
  readonly modelId: string
  readonly purpose: string
  readonly requests: number
  readonly unpricedBefore: number
  readonly usdBefore: number
  readonly usd: number
}

export interface CostRepriced {
  readonly throughSeq: number
  readonly lines: readonly CostRepricedLine[]
}
