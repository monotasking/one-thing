import type { FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { modelCompareView } from './ext-view-model-compare'
import { translationView } from './ext-view-translate'

/**
 * **扩展记在会话账本里的记录 → 屏上某条消息多出来的一格**(登记表;10-26 立,第一批两行:自动翻译、分叉对比模型)。
 *
 * 契约 `fold` 不认识扩展的记录:`ext/<扩展 id>/<名字>` 原样堆在 `fold.ext[扩展 id]` 那一格(没人登记折法时是记录数组,
 * 部分折账里按 seq 归页,`session.page` 的描述)。屏上要画它们,得有人说「哪只扩展的哪几条记录、挂到哪条消息的哪一格」——
 * 说这句话的是每只扩展自己那一行(`ext-view-<扩展>.ts`),`folded-view.ts` 只读这张表,一只扩展的名字都不点
 * (仓根「能力自述、别人读表」;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §9 演练里那张「扩展记录登记表」)。
 * 加一只扩展的一格 = 它自己的一只文件 + 这里一行 + 聊天区画那一格的组件;流、机器、摆放零改动。
 *
 * 挂在哪(`on`)只有两种,都是摆放本来就知道的位置:
 *  · `answer`:一轮的回答,键是 runId(拆开的一轮挂在最后一段上 —— 那一轮的收尾在那里);
 *  · `turn`:一轮起头那条用户消息,键是**它之前那条消息的 id**(会话开头是 null)—— 分叉点就是这样记的,所以从同一处分出去的
 *    几条分支上,那一句都挂着同一格。
 */
export interface ExtMessageView {
  /** 账本里这只扩展的 id(`fold.ext` 的键)。 */
  readonly ext: string
  /** 挂到 `ProjectedMessage` 的哪一格(走索引签名;读的人在 `chat-view-types.ts` 认形)。 */
  readonly field: string
  readonly on: 'answer' | 'turn'
  /**
   * 这只扩展的原始记录(按 seq)→ 键 → 那一格的值。值要**身份稳定**:同一件事没变就交回上一次那个对象(聊天区按消息对象
   * 身份决定重不重渲)。`fold` 给读得到账本别处事实的那几格(分支、各轮的状态)。每份折账算一次。
   */
  readonly index: (records: readonly SealedSessionRecord[], fold: FoldedSession) => ReadonlyMap<string | null, object>
}

export const EXT_MESSAGE_VIEWS: readonly ExtMessageView[] = [translationView, modelCompareView]

/** `fold.ext` 那一格里的原始记录(没人登记折法时是数组;形不对当没有)。 */
export function extRecordsOf(fold: FoldedSession, ext: string): readonly SealedSessionRecord[] {
  const node = fold.ext[ext]
  return Array.isArray(node) ? (node as readonly SealedSessionRecord[]) : []
}
