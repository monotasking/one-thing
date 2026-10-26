import { chooseBackend } from './backends'
import type { TranslateReviewBackend } from './translate-review-backend'
import { NextTranslateReviewBackend } from './next/translate-review-next'

/** 翻译审校用哪套实现(接缝 `translate-review-backend.ts`)。只有新后端有 —— 只交 `next`。判据只在 `backends.ts`。 */
const builtNext: { current?: NextTranslateReviewBackend } = {}

const nextTranslateReview = (): TranslateReviewBackend => {
  builtNext.current = new NextTranslateReviewBackend()
  return builtNext.current
}

export function translateReviewBackend(): TranslateReviewBackend | undefined {
  return chooseBackend({ next: nextTranslateReview })
}

/** **HMR 退役**:复用新后端那一份的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
