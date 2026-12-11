import type { MessageKey } from '../i18n'
import type { FileMention, PickRootLike } from './file-mentions-source'


export type FileMentionsAnswer =
  | {
      readonly kind: 'hits'
      readonly mentions: FileMention[]
      readonly ranked: boolean
    }
  | { readonly kind: 'note'; readonly note: MessageKey }

export interface FileMentionsBackend {
  readonly waitsForComposition: boolean
  search: (query: string, cwd: string | null, sessionId: string, roots?: readonly PickRootLike[]) => Promise<FileMentionsAnswer>
}
