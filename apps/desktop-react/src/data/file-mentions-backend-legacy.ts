import type { FileMentionsAnswer, FileMentionsBackend } from './file-mentions-backend'
import { FILE_MENTION_LIMIT, toFileMentions } from './file-mentions-source'
import type { PickRootLike } from './file-mentions-source'
import { filesPort } from './files-port'

export class LegacyFileMentionsBackend implements FileMentionsBackend {
  readonly waitsForComposition = false

  async search(query: string, cwd: string | null, sessionId: string, roots?: readonly PickRootLike[]): Promise<FileMentionsAnswer> {
    const port = await filesPort()
    const response = await port.list({
      ...(cwd ? { cwd } : {}),
      query,
      limit: FILE_MENTION_LIMIT,
      ...(sessionId ? { sessionId } : {}),
      ...(roots && roots.length > 0 ? { roots: roots.map((root) => root.path) } : {}),
    })
    if (!response.success) throw new Error(response.error)
    return { kind: 'hits', mentions: toFileMentions(response, cwd, roots), ranked: false }
  }
}
