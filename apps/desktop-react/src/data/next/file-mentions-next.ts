import type { ContractClient } from '@onething/client-next/client-next-client'
import { workspaceContract, type WorkspaceContract, type WorkspaceFile } from '@onething/contract/workspace'
import type { FileMentionsAnswer, FileMentionsBackend } from '../file-mentions-backend'
import { FILE_MENTION_LIMIT } from '../file-mentions-source'
import type { FileMention } from '../file-mentions-source'
import { nextApi } from './next-connection'

/**
 * **新后端的 `@` 文件候选**(S4-b 笔 9;接缝 `../file-mentions-backend.ts`;正本 `docs/design/rewrite-2026-10/workspace.md`
 * §1–§4、交接 U53)。
 *
 * 问 `workspace.files({sessionId, query, limit})`:只列这条会话工作目录里的文件(`.gitignore` 写的、`node_modules` 这类、
 * 权限表的敏感区都不列),给了词就按列表挑选挑 —— 认拼音全拼与首字母、子序列,文件名挑中的排在只有路径挑中的前面 ——
 * 每条带 `match.ranges`(命中的字在相对路径里的位置)。所以:
 *  · 候选是**后端挑好排好的**(`ranked: true`),壳不再按「标签里含这个词」收窄(那会把拼音挑中的筛掉);
 *  · 高亮直接用 `match.ranges`(标签就是那条相对路径,区间原样对得上);
 *  · 路径是相对工作目录的,候选的 `path` 要绝对路径(落进草稿的那一枚引用经得起换目录):拼上工作目录;
 *  · 聊天会话没有工作目录:后端答 `NO_WORKDIR`,抽屉里说「这条会话没有工作目录」;工作目录本身在敏感区里
 *    (`sensitiveWorkdir`):一条都不列,说一句为什么是空的。
 * 新后端只搜工作目录:开着的目录面板(`roots` 里不是工作目录的那几格)在这里不搜 —— 新契约没有「按根搜」这一口。
 */

export interface NextFileMentionsDeps {
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
}

const DEFAULT_DEPS: NextFileMentionsDeps = { workspace: () => nextApi(workspaceContract) }

/** 工作目录 + 一条相对它的路径 = 绝对路径。 */
function joinPath(workdir: string, relative: string): string {
  return workdir.endsWith('/') ? `${workdir}${relative}` : `${workdir}/${relative}`
}

/** 后端的一条 → 一条候选(类型都是文件:`workspace.files` 只列文件)。标签就是相对路径,命中区间原样挂上。 */
export function mentionOf(file: WorkspaceFile, workdir: string): FileMention {
  return {
    path: joinPath(workdir, file.path),
    label: file.path,
    type: 'file',
    ...(file.match && file.match.ranges.length > 0 ? { ranges: file.match.ranges } : {}),
  }
}

export class NextFileMentionsBackend implements FileMentionsBackend {
  /** 后端认拼音:组字期间的半截读音不拿去挑,选完字再问(判词在接缝上)。 */
  readonly waitsForComposition = true
  readonly #deps: NextFileMentionsDeps

  constructor(deps: NextFileMentionsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async search(query: string, cwd: string | null, sessionId: string): Promise<FileMentionsAnswer> {
    if (!sessionId) return { kind: 'note', note: 'composer.fileNoWorkdir' }
    let answer: Awaited<ReturnType<ContractClient<WorkspaceContract>['queries']['files']>>
    try {
      const client = await this.#deps.workspace()
      answer = await client.queries.files({ sessionId, ...(query ? { query } : {}), limit: FILE_MENTION_LIMIT })
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'NO_WORKDIR') return { kind: 'note', note: 'composer.fileNoWorkdir' }
      throw error
    }
    if (answer.sensitiveWorkdir) return { kind: 'note', note: 'composer.fileSensitiveWorkdir' }
    // 工作目录这一格还没到手(会话列表那一份还没读到):路径拼不出绝对路径,这一发当没找到,下一次击键再问。
    if (!cwd) return { kind: 'hits', mentions: [], ranked: true }
    return { kind: 'hits', mentions: answer.items.map((file) => mentionOf(file, cwd)), ranked: true }
  }
}
