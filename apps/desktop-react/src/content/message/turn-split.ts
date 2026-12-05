import type { SegmentModel } from '../model/segments'
// 表装好(副作用 import):这个文件按 kind 查表(`prose` 那一问),所以它负责保证表在 ——
// 与 `assemble/index.ts` / `SegmentView.tsx` 同一条纪律,不靠「别人碰巧先 import 了」。
import '../segments'
import { resolveSegment } from '../segments/registry'

/**
 * **一轮回复切成两半:过程区 / 最终回答**(2026-11-28)。
 *
 * ── 它回答的是哪一句话 ────────────────────────────────────────────────────
 * 一轮里通常有几十件事:思考、命令、改文件、工具调用、几句中途说明,最后才是回答。
 * 屏幕只该完整摆出**回答**,其余收进一个可折叠的过程区。所以「哪几段是回答」必须在
 * 摆上屏之前就说清楚 —— 这件事是**装配产物的事实**,不是渲染层每帧自己猜一遍。
 *
 * ── 判据只读表,不点名任何一型(仓根「加功能不许改骨架」法)──────────────────
 * 「这一段算不算这一轮的回答」问的是段表里那格 **`prose`**(每一型自述的那一问,
 * `segments/registry.ts`):正文段与图片说是,思考 / 工具卡 / 检索 / 压缩折痕说不是。
 * 于是**加一种新的段**(比如一张图表卡、一段音频)不用改这个文件:它没答 `prose`
 * 就默认落进过程区,答了就当回答 —— 分界靠自述,不靠这里列一张能力表。
 *
 * ── 为什么回答只取「最后一段」 ────────────────────────────────────────────
 * 段落是按发生先后排的,而这一轮的回答按定义排在最后。中间那几段正文是**中途说明**
 * (「我先看一下 X」),它们后面还跟着工具,所以不是回答 —— 收进过程区正是要治的那
 * 件事。相邻的文本 part 在锚点步就并成了一段(`assemble/anchor.ts` 的 `pendingText`),
 * 所以「连续两段正文」不会出现,「最后一段」不存在歧义。
 *
 * ── 流式期间这个分界会动,而**动的是标记不是节点** ─────────────────────────
 * 中途说明先到、工具调用后到的那一刻,那一段正文从「回答」变成「过程」—— 这不是
 * 判据不稳,是这一轮的事实真的变了。所以视图那边**不按这个分界重新挂载任何一段**:
 * 所有段始终是消息那一列的直接子项,变的只有一个零高标记的位置(`TurnReply`)。
 * 这条判据的来历在 `docs/stream-geometry-2026-09.md` §1:列表 key 一换就是整段重挂。
 */
export interface TurnSplit {
  /** 回答之前的那几段(思考 / 工具 / 检索 / 中途说明)。 */
  readonly process: readonly SegmentModel[]
  /** 最终回答。今天最多一段;没有回答(还只在干活)时是空。 */
  readonly final: readonly SegmentModel[]
}

const NO_FINAL: readonly SegmentModel[] = []

/** 这一段算不算「这一轮说了话」(读段表那格 `prose`,缺席 = 不算)。 */
export function isAnswerSegment(segment: SegmentModel): boolean {
  return resolveSegment(segment.kind).prose?.(segment) === true
}

/**
 * 过程区里有没有**真在干活**的东西(而不是一段被后到的工具挤成「过程」的说明)。
 *
 * 只有它成立才画折叠条:一条从头到尾只有正文的消息(最常见的问答)不该凭空多出一行
 * 「用时」;而「一张图片 + 一段说明」也不该被折起来 —— 图片自己答了 `prose`。
 */
export function hasWorkSegment(process: readonly SegmentModel[]): boolean {
  return process.some((segment) => !isAnswerSegment(segment))
}

export function splitTurnSegments(segments: readonly SegmentModel[]): TurnSplit {
  const last = segments[segments.length - 1]
  if (!last || !isAnswerSegment(last)) return { process: segments, final: NO_FINAL }
  return { process: segments.slice(0, -1), final: [last] }
}
