import type { Mutation, Query } from './kernel'


export interface TranslateReviewResult {
  readonly translation: string | null
  readonly final: string | null
}

export interface TranslateReviewBackend {
  defaultTarget(): Query<string>
  readonly start: Mutation<{ readonly text: string; readonly target: string; readonly spaceId: string }, string>
  result(jobId: string): Query<TranslateReviewResult>
}

export const TRANSLATE_REVIEW_KIND = 'translate-review'
