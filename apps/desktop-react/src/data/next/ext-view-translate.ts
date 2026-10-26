import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { Translation } from '@onething/contract/translate'
import type { ProjectedTranslation } from '../chat-view-types'
import type { ExtMessageView } from './ext-views'

/**
 * **自动翻译的译文挂在回答上**(扩展 `translate`:每轮完整结束后记一条 `ext/translate/result { messageId, runId, target, text }`,
 * messageId 就是那一轮的 runId;契约 `packages/contract/translate.ts`)。同一条回答记过两次的,后来的那条为准。
 * 没开那只扩展的会话里一条这种记录都没有,于是这一格永远缺席,屏上什么都不多。
 */
const TRANSLATE_RESULT = 'ext/translate/result'

const cache = new WeakMap<SealedSessionRecord, ProjectedTranslation>()

function translationOf(record: SealedSessionRecord): ProjectedTranslation | undefined {
  const hit = cache.get(record)
  if (hit) return hit
  const data = record.data as Partial<Translation> | null
  if (!data || typeof data.messageId !== 'string' || typeof data.text !== 'string' || typeof data.target !== 'string') return undefined
  const translation: ProjectedTranslation = { target: data.target, text: data.text }
  cache.set(record, translation)
  return translation
}

export const translationView: ExtMessageView = {
  ext: 'translate',
  field: 'translation',
  on: 'answer',
  index: (records) => {
    const byAnswer = new Map<string, ProjectedTranslation>()
    for (const record of records) {
      if (record.type !== TRANSLATE_RESULT) continue
      const translation = translationOf(record)
      if (translation) byAnswer.set((record.data as Translation).messageId, translation)
    }
    return byAnswer
  },
}
