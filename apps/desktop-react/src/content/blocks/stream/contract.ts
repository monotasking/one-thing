
export type BlockMidwayPolicy =
  | 'grow'
  | 'hold'

export type BlockSettledPolicy =
  | 'same'
  | 'swap'

export type BlockFailurePolicy =
  | 'source'
  | 'honest'

export type BlockIdentityPolicy =
  | 'origin'
  | 'ref'

export type BlockGeometryPolicy =
  | 'flow'
  | 'reserve'

export interface BlockCommitResult {
  text: string
  insertAt: number
  insertLen: number
}

export type BlockCommit = (source: string) => BlockCommitResult | undefined

export interface BlockStreamContract {
  midway: BlockMidwayPolicy
  settled: BlockSettledPolicy
  failure: BlockFailurePolicy
  identity: BlockIdentityPolicy
  geometry: BlockGeometryPolicy
  commit?: BlockCommit
}

export const BLOCK_STREAM_QUESTIONS = [
  'midway',
  'settled',
  'failure',
  'identity',
  'geometry',
] as const

export function missingStreamAnswer(contract: BlockStreamContract | undefined): string | undefined {
  if (!contract) return BLOCK_STREAM_QUESTIONS.join(' / ')
  const missing = BLOCK_STREAM_QUESTIONS.filter((key) => contract[key] === undefined)
  return missing.length > 0 ? missing.join(' / ') : undefined
}
