import type { Workflow } from '@onething/contract/job-records'

export interface TranslateReviewInput extends Record<string, unknown> {
  readonly text: string
  readonly target: string
}

export const TRANSLATE_REVIEW_WORKFLOW: Workflow = {
  id: 'translate-review',
  title: '翻译 → 确认 → 审校',
  start: 'translate',
  nodes: {
    translate: {
      kind: 'call',
      system: 'Translate the text into the target language named on the first line. Reply with the translation only, keeping the formatting.',
      prompt: 'Target language: {{input.target}}\n\n{{input.text}}',
      next: 'confirm',
    },
    confirm: { kind: 'wait', on: { kind: 'confirm' }, next: 'review' },
    review: {
      kind: 'call',
      system: 'Review a translation against its original: fix mistranslations, omissions and unnatural wording, and follow the reviewer note when there is one. Reply with the final translation only.',
      prompt: 'Target language: {{input.target}}\n\nOriginal:\n{{input.text}}\n\nTranslation:\n{{nodes.translate.output}}\n\nReviewer note:\n{{nodes.confirm.output}}',
      next: null,
    },
  },
}
