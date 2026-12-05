import type { Workflow } from '@onething/contract/job-records'
import type { ExtensionTexts } from '@onething/backend-next/extension'

export interface TranslateReviewInput extends Record<string, unknown> {
  readonly text: string
  readonly target: string
}

export const TRANSLATE_REVIEW_WORKFLOW_ID = 'translate-review'

export const TRANSLATE_REVIEW_TEXTS = { translate: 'translate-review-translate.md', review: 'translate-review-review.md' } as const

export const translateReviewWorkflow = (texts: ExtensionTexts): Workflow => ({
  id: TRANSLATE_REVIEW_WORKFLOW_ID,
  title: '翻译 → 确认 → 审校',
  start: 'translate',
  nodes: {
    translate: {
      kind: 'call',
      system: texts.get(TRANSLATE_REVIEW_TEXTS.translate),
      prompt: 'Target language: {{input.target}}\n\n{{input.text}}',
      next: 'confirm',
    },
    confirm: { kind: 'wait', on: { kind: 'confirm' }, next: 'review' },
    review: {
      kind: 'call',
      system: texts.get(TRANSLATE_REVIEW_TEXTS.review),
      prompt: 'Target language: {{input.target}}\n\nOriginal:\n{{input.text}}\n\nTranslation:\n{{nodes.translate.output}}\n\nReviewer note:\n{{nodes.confirm.output}}',
      next: null,
    },
  },
})
