import type { Mutation, Query } from './kernel'

/**
 * **翻译审校的数据层接缝**(10-26;任务面「新建 → 翻译审校」与那种任务的结果视图)。只有新后端有(扩展 translate-review:契约
 * `translateReview.start` 起一个「翻译 → 等你确认 → 审校」的任务、`translateReview.get` 答译文与终稿;设置 `translate-review`
 * 那一节的 `target` 是缺省译成什么),所以只有一套实现 `next/translate-review-next.ts`。确认、暂停、取消走任务那一套。
 */

export interface TranslateReviewResult {
  /** 译文(还没译完为 null)。 */
  readonly translation: string | null
  /** 审校后的终稿(还没审完为 null)。 */
  readonly final: string | null
}

export interface TranslateReviewBackend {
  /** 缺省译成什么(设置里那一格)。 */
  defaultTarget(): Query<string>
  /** 起一次。答任务 id。 */
  readonly start: Mutation<{ readonly text: string; readonly target: string; readonly spaceId: string }, string>
  /** 一次翻译审校的译文与终稿(那个任务又记了一条就后台对账)。 */
  result(jobId: string): Query<TranslateReviewResult>
}

/** 翻译审校起的任务,图的种类叫这个(任务面据它挑结果视图)。 */
export const TRANSLATE_REVIEW_KIND = 'translate-review'
