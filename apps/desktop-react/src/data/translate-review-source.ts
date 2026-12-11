import { chooseBackend } from './backends'
import type { TranslateReviewBackend } from './translate-review-backend'
import { NextTranslateReviewBackend } from './next/translate-review-next'

const builtNext: { current?: NextTranslateReviewBackend } = {}

const nextTranslateReview = (): TranslateReviewBackend => {
  builtNext.current = new NextTranslateReviewBackend()
  return builtNext.current
}

export function translateReviewBackend(): TranslateReviewBackend | undefined {
  return chooseBackend({ next: nextTranslateReview })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
