import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { Translation } from '@onething/contract/translate'
import type { ProjectedTranslation } from '../chat-view-types'
import type { ExtMessageView } from './ext-views'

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
