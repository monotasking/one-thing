import type { SessionChapter, SessionMarker } from '../expose/types'
import { chooseBackend } from './backends'
import { legacyTocBackend } from './toc-backend-legacy'
import { nextTocBackend } from './next/toc-next'

/**
 * **目录 rail 的数据层接缝**(10-26;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §1「章节标题不做,目录 rail 只列用户
 * 消息」、§4 ⑤)。
 *
 * rail 要两样素材:**键**(这条会话的用户消息锚点,一键一条,点了滚过去)与**章**(把键分成几段的标题)。两套实现:
 *  · 旧后端 `toc-backend-legacy.ts`:键是 `sessions.getUserMarkers`、章是 `sessions.getSegments`(整本账本折一遍才答得出,
 *    所以排在首屏之后、空闲里取);
 *  · 新后端 `next/toc-next.ts`:键从机器手里那份折账推(屏上这条分支的用户消息,§1「用户锚点从折账推」),**没有章** ——
 *    章那一格答 `null`,rail 只画键。手里是几页时只列已装载的那几句,往上翻一页 rail 就长一截(与消息列同一份数据,
 *    点到的每一键都落得下)。
 * 挑哪一套只在这里经 `chooseBackend` 判;rail 的开合、量坐标、落点留在 `toc/` 里,两套共用。读法是一组 hook(理由同
 * `models-backend.ts` 文件头:两边缓存的形状不同,一程只连一台后端,同一个组件这一生调到的永远是同一组)。
 */
export interface TocBackend {
  /** 换到这条会话时取一次素材(幂等)。没有要取的就什么都不做。 */
  ensure: (sessionId: string) => void
  readonly reads: TocReads
}

export interface TocReads {
  /** 键:这条会话的用户消息锚点(次序 = 屏上的次序)。还没取到是 undefined。身份稳定:没变就是同一个数组。 */
  useMarkers: (sessionId: string) => readonly SessionMarker[] | undefined
  /** 章。还没取到是 undefined;`null` = 这台后端没有章,rail 只画键。 */
  useChapters: (sessionId: string) => readonly SessionChapter[] | null | undefined
}

export function tocBackend(): TocBackend {
  return chooseBackend({ legacy: legacyTocBackend, next: nextTocBackend })
}
