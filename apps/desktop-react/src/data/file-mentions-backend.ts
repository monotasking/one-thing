import type { MessageKey } from '../i18n'
import type { FileMention, PickRootLike } from './file-mentions-source'

/**
 * **`@` 文件候选这一面的接缝**(S4-b 笔 9;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2、§6 笔 9)。
 *
 * `file-mentions-source.ts` 里随后端而变的只有「一个词问到哪、答回来怎么摆成候选」这一件:旧后端问 `files.list`
 * (几个搜索根并列、壳侧筛到工作目录名下、候选到手之后再按词收窄),新后端问 `workspace.files`(只搜这条会话的工作目录,
 * 后端按列表挑选挑、带拼音与命中区间,敏感区不列)。竞速令牌、「失败不清候选」、抽屉一收候选就散,都留在
 * `file-mentions-source.ts`,两套共用。各后端一套实现(旧的 `file-mentions-backend-legacy.ts`、新的
 * `next/file-mentions-next.ts`),只在 `backends.ts` 挑。
 */

/** 一次问到的答案。拉不到(连不上、后端说不成)就抛,原话在 `message` 里。 */
export type FileMentionsAnswer =
  | {
      readonly kind: 'hits'
      readonly mentions: FileMention[]
      /**
       * 候选是**后端按这个词挑好、排好的**(新后端)。为真时壳不再按词在手里那批里收窄 —— 后端认拼音、认子序列,
       * 壳那一句「标签里含这个词」会把它挑中的那几条筛掉。
       */
      readonly ranked: boolean
    }
  /** 这条会话这一刻没有可挑的文件,而且说得出为什么(没有工作目录、工作目录在敏感区里):抽屉里说这一句。 */
  | { readonly kind: 'note'; readonly note: MessageKey }

export interface FileMentionsBackend {
  /**
   * 输入法还在组字时(拼音没选成字)输入框**不报 token**,组字结束那一下再报(新后端为真:它认拼音,半截读音会被当成词
   * 去挑;`notes.md`「还在选字时不触发搜索」)。旧后端为假 —— 那一侧与从前逐字相同,组字期间照旧每一下都报。
   */
  readonly waitsForComposition: boolean
  search: (query: string, cwd: string | null, sessionId: string, roots?: readonly PickRootLike[]) => Promise<FileMentionsAnswer>
}
