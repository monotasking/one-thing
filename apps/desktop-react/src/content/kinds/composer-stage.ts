import type { ChatSourceStatus } from '../../data/chat-backend'

/**
 * **输入框此刻该不该停在「空舞台」** —— 会话叶那一格 `data-composer-empty`
 * 的唯一判据(它决定输入框停在叶子中下方 42%,以及那只角色显不显)。
 *
 * ── 为什么空 / 满要问两处事实 ────────────────────────────────────────────
 * 消息流自己那份账本(`ChatSourceState`)要冷载之后才有答案;而在它答上来之前,
 * 会话摘要(`SessionSummary.messageCount`)有时已经能说「这条会话一条消息都没有」。
 * 两端都问,是为了**打开这一屏时位置不来回跳**:
 *
 *  · `ready` —— 账本是权威,空就是空;
 *  · `idle` / `loading` —— 账本还答不出。摘要明说 0 条、或者这条会话是本次进程
 *    **刚建成**的(`data/sessions-source.ts` 的 `justCreatedIds`),那就当场落在
 *    空舞台;两者都没有(摘要没算过 `null`,比如新后端的卡片没有 `messageCount`)
 *    时先站底边,等 `ready` 再判 —— 一条**有内容**的会话不该先跑上去。
 *
 * 最后这一条是用户报障的反面:新后端下 `messageCount` 恒 null,新建会话若也走
 * 「先站底边」,屏幕上的输入框会从中间落到底、再弹回中间(真机量到
 * 408 → 753 → 408),看起来就是**新会话闪烁**。所以「刚建成」这一格事实必须
 * 参与判据,它不是摘要的替代,是摘要缺席时的补充。
 *
 * `error` 判空舞台没有意义:那时账本不知道、摘要也不作数,让输入框留在底边,
 * 不要用一次跳动替一句错误读数说话。
 */
export interface ComposerStageFacts {
  /** 这一格绑的会话;空串是「还没绑会话」的保留键。 */
  readonly sessionId: string
  readonly status: ChatSourceStatus
  /** 账本上此刻有没有东西(消息或 overlay 任意一条)。 */
  readonly hasContent: boolean
  /** 会话摘要里的条数;`null` = 后端没算过这一格。 */
  readonly summaryCount: number | null
  /** 本次进程里刚建成的会话(`justCreatedIds`)。 */
  readonly justCreated: boolean
}

export function composerStageOf(facts: ComposerStageFacts): boolean {
  if (facts.sessionId === '') return true
  if (facts.status === 'ready') return !facts.hasContent
  if (facts.status === 'loading' || facts.status === 'idle') {
    return !facts.hasContent && (facts.summaryCount === 0 || facts.justCreated)
  }
  return false
}
