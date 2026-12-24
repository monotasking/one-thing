import type { FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { automationView } from './ext-view-automation'
import { modelCompareView } from './ext-view-model-compare'
import { translationView } from './ext-view-translate'

export interface ExtMessageView {
  readonly ext: string
  readonly field: string
  readonly on: 'answer' | 'turn'
  readonly index: (records: readonly SealedSessionRecord[], fold: FoldedSession) => ReadonlyMap<string | null, object>
}

export const EXT_MESSAGE_VIEWS: readonly ExtMessageView[] = [translationView, modelCompareView, automationView]

export function extRecordsOf(fold: FoldedSession, ext: string): readonly SealedSessionRecord[] {
  const node = fold.ext[ext]
  return Array.isArray(node) ? (node as readonly SealedSessionRecord[]) : []
}
