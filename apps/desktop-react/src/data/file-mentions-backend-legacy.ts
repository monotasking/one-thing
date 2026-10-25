import type { FileMentionsAnswer, FileMentionsBackend } from './file-mentions-backend'
import { FILE_MENTION_LIMIT, toFileMentions } from './file-mentions-source'
import type { PickRootLike } from './file-mentions-source'
import { filesPort } from './files-port'

/**
 * **旧后端那一套 `@` 文件候选**(S4-b 笔 9 从 `file-mentions-source.ts` 原样搬来;冻结,只修 bug)。接缝是
 * `file-mentions-backend.ts`,由 `data/backends.ts` 挑。问 `files.list`,答回来经 `toFileMentions` 摆成候选(判词 ——
 * 搜索根并列、有工作目录时筛到它名下、点名根那一档 —— 都在那只纯函数与 `file-mentions-source.ts` 的文件头上)。
 * 候选到手之后再按词收窄的那一手在抽屉那一头(`references/kinds/file.ts`),所以这里答 `ranked: false`。
 *
 * 读的那两格(`FILE_MENTION_LIMIT` / `toFileMentions`)只在方法里用:它与 `file-mentions-source.ts` 互相引,
 * 模块求值时不读对方的名字。
 */
export class LegacyFileMentionsBackend implements FileMentionsBackend {
  /** 组字期间照旧每一下都报(从前就是这样;判词在接缝上)。 */
  readonly waitsForComposition = false

  async search(query: string, cwd: string | null, sessionId: string, roots?: readonly PickRootLike[]): Promise<FileMentionsAnswer> {
    const port = await filesPort()
    const response = await port.list({
      ...(cwd ? { cwd } : {}),
      query,
      limit: FILE_MENTION_LIMIT,
      // 接入目录是 per-space 的,而「哪个 space」由会话归属决定
      // (`FilesListRequest.sessionId` 的契约注释)。没有会话就不带。
      ...(sessionId ? { sessionId } : {}),
      // 点名的根(09-18):工作目录在第一格,其后是开着的目录。缺席 = 老口径。
      ...(roots && roots.length > 0 ? { roots: roots.map((root) => root.path) } : {}),
    })
    // 后端说不成与抛出来的那一发是同一件事:都交给调用方落进 `error`。
    if (!response.success) throw new Error(response.error)
    return { kind: 'hits', mentions: toFileMentions(response, cwd, roots), ranked: false }
  }
}
